import * as vscode from 'vscode';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';
import { dispatchTrainingViaTowerIfAlive } from './towerManager';

export interface InvokerPhysical {
    gpu_model?: string;
    gpu_count?: number;
    gpu_memory_total?: string;
    ram_total?: string;
    swap_total?: string;
    cpu_cores?: string;
    gpu_temp_c?: number;
    gpu_power_watts?: number;
    gpu_tdp_watts?: number;
    gpu_compute_util_pct?: number;
}

export interface InvokerNode {
    worker_ip: string;
    hostname?: string;
    status: string;
    pause_state?: string;
    physical?: InvokerPhysical;
    limits?: {
        max_gpu_percent?: number;
        max_ram?: string;
        max_cpu_cores?: number;
        shm_size_gb?: number;
    };
    k8s_conditions?: {
        ready?: boolean;
        disk_pressure?: boolean;
        memory_pressure?: boolean;
    };
    k8s_gpu_plugin?: {
        capacity?: number;
        allocatable?: number;
        allocated?: number;
        status?: string;
    };
}

export interface ClusterTask {
    id?: string;
    study_id?: string;
    name?: string;
    worker?: string;
    status?: string;
    priority?: string;
    target_queue?: string;
    created_at?: string;
}

export function parseClusterTasksResponse(res: any): { running: ClusterTask[]; pending: ClusterTask[] } {
    if (!res || typeof res !== 'object') {
        return { running: [], pending: [] };
    }

    const running: ClusterTask[] = Array.isArray(res.running) ? res.running : [];
    const pending: ClusterTask[] = Array.isArray(res.pending) ? [...res.pending] : [];

    if (Array.isArray(res.queued)) {
        for (const item of res.queued) {
            if (item && typeof item === 'object') {
                pending.push({ ...item, status: item.status || 'queued' });
            } else if (item !== undefined && item !== null) {
                pending.push({ id: String(item), status: 'queued' });
            }
        }
    } else if (res.queued && typeof res.queued === 'object') {
        for (const [queueName, queueItems] of Object.entries(res.queued)) {
            if (Array.isArray(queueItems)) {
                for (const item of queueItems) {
                    if (item && typeof item === 'object') {
                        const taskObj = item as Record<string, any>;
                        pending.push({
                            ...taskObj,
                            id: taskObj.id || taskObj.task_id,
                            study_id: taskObj.study_id,
                            status: taskObj.status || 'queued',
                            target_queue: taskObj.target_queue || queueName
                        });
                    } else if (item !== undefined && item !== null) {
                        pending.push({
                            id: String(item),
                            status: 'queued',
                            target_queue: queueName
                        });
                    }
                }
            } else if (typeof queueItems === 'number' && queueItems > 0) {
                pending.push({
                    id: `${queueName}:${queueItems}`,
                    name: `${queueItems} queued task(s)`,
                    status: 'queued',
                    target_queue: queueName
                });
            }
        }
    }

    return { running, pending };
}

export class ClusterApiClient {
    private static instance: ClusterApiClient;

    private cachedToken: string | null = null;
    private tokenExpiry: number = 0;

    private constructor() {}

    public static getInstance(): ClusterApiClient {
        if (!ClusterApiClient.instance) {
            ClusterApiClient.instance = new ClusterApiClient();
        }
        return ClusterApiClient.instance;
    }

    public getControlHost(): string {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<string>('controlHost', '192.168.1.71');
    }

    public getControlPort(): number {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<number>('controlPort', 32442);
    }

    public getAdminHost(): string {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<string>('adminHost', '127.0.0.1');
    }

    public getAdminPort(): number {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<number>('k8sAdminPort', 30001);
    }

    public getAdminUsername(): string {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<string>('adminUsername', 'wisrovi');
    }

    public getAdminPassword(): string {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<string>('adminPassword', '<your_password>');
    }

    public getMlflowPort(): number {
        const config = vscode.workspace.getConfiguration('neuralforge');
        return config.get<number>('mlflowPort', 23435);
    }

    public getMlflowTrackingUri(): string {
        return `http://${this.getControlHost()}:${this.getMlflowPort()}`;
    }

    /**
     * Authenticates with the Cluster Admin API and returns the Bearer token.
     */
    public async getAuthToken(): Promise<string | null> {
        const now = Date.now();
        if (this.cachedToken && this.tokenExpiry > now + 60000) {
            return this.cachedToken;
        }

        const adminHost = this.getAdminHost();
        const adminPort = this.getAdminPort();
        const username = this.getAdminUsername();
        const password = this.getAdminPassword();

        try {
            const loginPayload = JSON.stringify({ username, password });
            const res = await this.httpRequest({
                host: adminHost,
                port: adminPort,
                path: '/api/v1/auth/login',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(loginPayload)
                }
            }, loginPayload);

            if (res && res.access_token) {
                this.cachedToken = res.access_token;
                this.tokenExpiry = now + 12 * 3600 * 1000; // 12 hours validity
                return this.cachedToken;
            }
        } catch (err) {
            console.warn('Failed to obtain Cluster Admin token:', err);
        }
        return null;
    }

    /**
     * Fetch list of invoker nodes with physical GPU telemetry.
     */
    public async fetchInvokers(): Promise<InvokerNode[]> {
        const token = await this.getAuthToken();
        const adminHost = this.getAdminHost();
        const adminPort = this.getAdminPort();

        if (token) {
            try {
                const res = await this.httpRequest({
                    host: adminHost,
                    port: adminPort,
                    path: '/api/v1/invokers',
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (Array.isArray(res)) {
                    return res;
                }
            } catch (err) {
                console.warn('Admin API invokers failed, falling back to control server:', err);
            }
        }

        // Fallback to Control Server /workers
        try {
            const res = await this.httpRequest({
                host: this.getControlHost(),
                port: this.getControlPort(),
                path: '/workers',
                method: 'GET'
            });
            if (res && res.workers) {
                const list: InvokerNode[] = [];
                for (const [wname, info] of Object.entries(res.workers)) {
                    const ip = Array.isArray(info) && info.length > 0 ? info[0] : wname;
                    list.push({
                        worker_ip: String(ip),
                        hostname: wname,
                        status: 'online'
                    });
                }
                return list;
            }
        } catch {
            // Ignore
        }

        return [];
    }

    /**
     * Fetch active and queued tasks across the cluster.
     */
    public async fetchTasks(): Promise<{ running: ClusterTask[]; pending: ClusterTask[] }> {
        // Try Control Server /tasks first
        try {
            const res = await this.httpRequest({
                host: this.getControlHost(),
                port: this.getControlPort(),
                path: '/tasks',
                method: 'GET'
            });
            if (res) {
                return parseClusterTasksResponse(res);
            }
        } catch (err) {
            console.warn('Control server tasks failed, trying admin API:', err);
        }

        // Try Admin API
        const token = await this.getAuthToken();
        if (token) {
            try {
                const active = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: '/api/v1/tasks/active',
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                return {
                    running: Array.isArray(active) ? active : [],
                    pending: []
                };
            } catch {
                // Ignore
            }
        }

        return { running: [], pending: [] };
    }

    /**
     * Submits a training YAML configuration to the cluster.
     */
    public async submitTraining(
        filePath: string,
        yamlContent: string,
        options: { mode?: string; workerName?: string; priority?: string; startAt?: string } = {}
    ): Promise<{ success: boolean; study_id?: string; message?: string; error?: string }> {
        const host = this.getControlHost();
        const port = this.getControlPort();
        const filename = path.basename(filePath);
        if (!options.workerName && !options.startAt && (!options.mode || options.mode === 'public')) {
            const towerDispatch = await dispatchTrainingViaTowerIfAlive(yamlContent, filename);
            if (towerDispatch.handled) {
                if (towerDispatch.study_id) {
                    return { success: true, study_id: towerDispatch.study_id, message: towerDispatch.message };
                }
                return { success: false, error: towerDispatch.error };
            }
        }
        const mode = options.mode || 'public';
        const priority = options.priority || 'medium';

        const boundary = '----NeuralForgeBoundary' + Math.random().toString(36).substring(2);
        let postData = '';
        postData += `--${boundary}\r\n`;
        postData += `Content-Disposition: form-data; name="mode"\r\n\r\n${mode}\r\n`;
        postData += `--${boundary}\r\n`;
        postData += `Content-Disposition: form-data; name="priority"\r\n\r\n${priority}\r\n`;
        if (options.workerName) {
            postData += `--${boundary}\r\n`;
            postData += `Content-Disposition: form-data; name="worker_name"\r\n\r\n${options.workerName}\r\n`;
        }
        if (options.startAt) {
            postData += `--${boundary}\r\n`;
            postData += `Content-Disposition: form-data; name="start_at"\r\n\r\n${options.startAt}\r\n`;
        }
        postData += `--${boundary}\r\n`;
        postData += `Content-Disposition: form-data; name="config_file"; filename="${filename}"\r\n`;
        postData += `Content-Type: application/x-yaml\r\n\r\n`;
        postData += yamlContent;
        postData += `\r\n--${boundary}--\r\n`;

        try {
            const res = await this.httpRequest({
                host,
                port,
                path: '/train',
                method: 'POST',
                headers: {
                    'Content-Type': `multipart/form-data; boundary=${boundary}`,
                    'Content-Length': Buffer.byteLength(postData)
                }
            }, postData);

            if (res && res.study_id) {
                return {
                    success: true,
                    study_id: res.study_id,
                    message: res.message || `Training successfully dispatched. Study ID: ${res.study_id}`
                };
            }
            if (res && res.error) {
                return { success: false, error: res.error };
            }
            return { success: true, study_id: res?.study_id, message: JSON.stringify(res) };
        } catch (err: any) {
            return { success: false, error: err.message || 'Failed to submit training job to Control Server' };
        }
    }

    /**
     * Cancels an active or queued training study.
     */
    public async cancelStudy(studyId: string): Promise<{ success: boolean; message: string }> {
        let success = false;
        let message = '';

        // Cancel via Control Server
        try {
            const res = await this.httpRequest({
                host: this.getControlHost(),
                port: this.getControlPort(),
                path: `/study/${encodeURIComponent(studyId)}/cancel`,
                method: 'POST'
            });
            const isErrorPayload = Boolean(
                res && typeof res === 'object' && (res.status === 'error' || res.error)
            );
            if (res !== null && res !== undefined && !isErrorPayload) {
                success = true;
                if (typeof res === 'object') {
                    message =
                        res.message ||
                        (res.status === 'Cancellation requested'
                            ? `Cancellation requested for study ${studyId}.`
                            : `Study ${studyId} cancelled.`);
                } else {
                    message = `Study ${studyId} cancelled.`;
                }
            }
        } catch {
            // Attempt admin API fallback
        }

        // Cancel via Admin API
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/tasks/${encodeURIComponent(studyId)}/cancel`,
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const isAdminErr = Boolean(
                    res && typeof res === 'object' && (res.status === 'error' || res.error)
                );
                if (res !== null && res !== undefined && !isAdminErr) {
                    success = true;
                    if (typeof res === 'object' && res.message) {
                        message = res.message;
                    }
                }
            } catch {
                // Ignore
            }
        }

        return { success, message: message || (success ? `Study ${studyId} cancelled.` : `Failed to cancel study ${studyId}`) };
    }

    /**
     * Retrieves real-time execution logs for a study.
     */
    public async fetchTaskLogs(studyId: string, limit: number = 200): Promise<string[]> {
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/tasks/${encodeURIComponent(studyId)}/logs?limit=${limit}`,
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (res && Array.isArray(res.logs)) {
                    return res.logs;
                }
            } catch (err) {
                console.warn('Failed to fetch logs from admin API:', err);
            }
        }
        return [];
    }

    /**
     * Retrieves trial metrics history for Optuna & YOLO convergence curves.
     */
    public async fetchStudyMetrics(studyId: string): Promise<any[]> {
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/tasks/${encodeURIComponent(studyId)}/metrics`,
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (Array.isArray(res)) {
                    return res;
                }
            } catch (err) {
                console.warn('Failed to fetch study metrics:', err);
            }
        }
        return [];
    }

    /**
     * Pre-flight dataset inspection (validates train/val splits, class counts, data.yaml).
     */
    public async inspectDataset(datasetPath: string): Promise<any> {
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/cluster/datasets/inspect?dataset_path=${encodeURIComponent(datasetPath)}`,
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                return res;
            } catch (err) {
                console.warn('Dataset inspect failed:', err);
            }
        }
        return null;
    }

    /**
     * Broadcasts Docker image pull to all invoker nodes across the cluster.
     */
    public async triggerBroadcastPull(targetImage: string = 'wisrovi/train_service:worker_executor_v1.0.0'): Promise<any> {
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/cluster/images/broadcast-pull?target_image=${encodeURIComponent(targetImage)}`,
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                return res;
            } catch (err: any) {
                return { status: 'error', message: err.message };
            }
        }
        return { status: 'error', message: 'Failed to authenticate with Cluster Admin API.' };
    }

    /**
     * Runs deep diagnostics on an invoker node.
     */
    public async diagnoseNode(workerIp: string): Promise<any> {
        const token = await this.getAuthToken();
        if (token) {
            return this.httpRequest({
                host: this.getAdminHost(),
                port: this.getAdminPort(),
                path: `/api/v1/invokers/${encodeURIComponent(workerIp)}/diagnose`,
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
        }
        return null;
    }

    /**
     * Prunes unused Docker objects and images on an invoker node.
     */
    public async pruneNodeDocker(workerIp: string): Promise<any> {
        const token = await this.getAuthToken();
        if (token) {
            return this.httpRequest({
                host: this.getAdminHost(),
                port: this.getAdminPort(),
                path: `/api/v1/invokers/${encodeURIComponent(workerIp)}/prune-docker`,
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` }
            });
        }
        return null;
    }

    /**
     * Resolves an MLflow run UUID associated with a given study ID or run ID.
     */
    public async resolveMlflowRunId(studyOrRunId: string): Promise<string[]> {
        const candidates: string[] = [];
        const addCandidate = (id?: any) => {
            if (typeof id === 'string' && id.trim() && !candidates.includes(id.trim())) {
                candidates.push(id.trim());
            }
        };

        // 1. Check Control Server /study/{id} for best_run_id or run_id metadata
        try {
            const studyRes = await this.httpRequest({
                host: this.getControlHost(),
                port: this.getControlPort(),
                path: `/study/${encodeURIComponent(studyOrRunId)}`,
                method: 'GET'
            });
            if (studyRes && typeof studyRes === 'object') {
                addCandidate(studyRes.best_run_id);
                addCandidate(studyRes.mlflow_run_id);
                addCandidate(studyRes.run_id);
                addCandidate(studyRes.result?.run_id);
            }
        } catch {
            // Continue to MLflow lookup
        }

        // 2. Query MLflow Tracking Server (:23435) experiment/runs API
        const mlflowHost = this.getControlHost();
        const mlflowPort = this.getMlflowPort();
        try {
            const expRes = await this.httpRequest({
                host: mlflowHost,
                port: mlflowPort,
                path: `/api/2.0/mlflow/experiments/get-by-name?experiment_name=${encodeURIComponent(studyOrRunId)}`,
                method: 'GET'
            });
            const expId = expRes?.experiment?.experiment_id;
            if (expId) {
                const searchBody = JSON.stringify({
                    experiment_ids: [String(expId)],
                    max_results: 5,
                    order_by: ['attributes.start_time DESC']
                });
                const runsRes = await this.httpRequest({
                    host: mlflowHost,
                    port: mlflowPort,
                    path: '/api/2.0/mlflow/runs/search',
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(searchBody)
                    }
                }, searchBody);
                if (Array.isArray(runsRes?.runs)) {
                    for (const run of runsRes.runs) {
                        addCandidate(run?.info?.run_id || run?.info?.run_uuid);
                    }
                }
            }
        } catch {
            // Fallback to direct run_uuid usage
        }

        // 3. Always include the user-provided identifier itself (in case a run_uuid was passed directly)
        addCandidate(studyOrRunId);
        return candidates;
    }

    /**
     * Downloads a binary artifact (default `model_weights/best.pt`) from MLflow HTTP `/get-artifact`.
     * Never fabricates placeholder text; rejects with a descriptive Error if unavailable.
     */
    public async downloadMlflowArtifact(
        studyOrRunId: string,
        artifactPath: string = 'model_weights/best.pt'
    ): Promise<{ buffer: Buffer; runId: string; artifactUrl: string }> {
        const mlflowHost = this.getControlHost();
        const mlflowPort = this.getMlflowPort();
        const runCandidates = await this.resolveMlflowRunId(studyOrRunId);

        const pathsToTry = [artifactPath];
        if (artifactPath === 'model_weights/best.pt') {
            pathsToTry.push('weights/best.pt', 'best.pt');
        }

        let lastError = 'Artifact not found on MLflow server';
        for (const runId of runCandidates) {
            for (const relPath of pathsToTry) {
                const artifactUrl = `http://${mlflowHost}:${mlflowPort}/get-artifact?path=${encodeURIComponent(relPath)}&run_uuid=${encodeURIComponent(runId)}`;
                try {
                    const buffer = await this.httpGetBinary(artifactUrl);
                    return { buffer, runId, artifactUrl };
                } catch (err: any) {
                    lastError = err?.message || String(err);
                }
            }
        }

        throw new Error(
            `Unable to download '${artifactPath}' for '${studyOrRunId}' from MLflow (${mlflowHost}:${mlflowPort}): ${lastError}`
        );
    }

    /**
     * Lists MLflow artifact files under a relative artifact directory (e.g. `extras/report` or `extras/xai`).
     */
    public async listMlflowArtifacts(
        studyOrRunId: string,
        dirPath: string = 'extras/report'
    ): Promise<{ runId: string; files: Array<{ path: string; is_dir: boolean; file_size?: number }> }> {
        const mlflowHost = this.getControlHost();
        const mlflowPort = this.getMlflowPort();
        const runCandidates = await this.resolveMlflowRunId(studyOrRunId);
        for (const runId of runCandidates) {
            try {
                const res = await this.httpRequest({
                    host: mlflowHost,
                    port: mlflowPort,
                    path: `/api/2.0/mlflow/artifacts/list?run_id=${encodeURIComponent(runId)}&path=${encodeURIComponent(dirPath)}`,
                    method: 'GET'
                });
                if (res && Array.isArray(res.files)) {
                    return { runId, files: res.files };
                }
            } catch {
                // try next candidate
            }
        }
        return { runId: runCandidates[0] || studyOrRunId, files: [] };
    }

    /**
     * Queries authenticated Cluster Admin API for optimal GPU compute node, falling back to live invokers.
     */
    public async recommendNode(minVramGb: number = 8.0, batchSize: number = 16): Promise<{ node: string; detail: string }> {
        const token = await this.getAuthToken();
        if (token) {
            try {
                const res = await this.httpRequest({
                    host: this.getAdminHost(),
                    port: this.getAdminPort(),
                    path: `/api/v1/cluster/recommend-node?min_vram_gb=${encodeURIComponent(String(minVramGb))}&batch_size=${encodeURIComponent(String(batchSize))}`,
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (res && res.recommended_node) {
                    return {
                        node: String(res.recommended_node),
                        detail: `VRAM: ${res.vram_gb ?? minVramGb} GB, Load: ${res.load_percent ?? 0}%`
                    };
                }
            } catch {
                // Fall back to invoker list
            }
        }

        const invokers = await this.fetchInvokers();
        const gpuWorkers = invokers.filter(
            inv => inv.worker_ip && inv.worker_ip !== '192.168.10.252' && !String(inv.hostname || '').includes('NAS_Train_service')
        );
        if (gpuWorkers.length > 0) {
            const chosen = gpuWorkers[0];
            const model = chosen.physical?.gpu_model || 'GPU Worker';
            const mem = chosen.physical?.gpu_memory_total || `${minVramGb}+ GB`;
            return { node: chosen.worker_ip, detail: `${model} (${mem})` };
        }

        throw new Error('No online GPU compute nodes available from Cluster Admin or Control Server.');
    }

    /**
     * Performs a binary HTTP/HTTPS GET following up to 3 redirects and validating non-HTML payload.
     */
    private httpGetBinary(targetUrl: string, redirectsLeft: number = 3): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            let parsedUrl: URL;
            try {
                parsedUrl = new URL(targetUrl);
            } catch {
                reject(new Error(`Invalid artifact URL: ${targetUrl}`));
                return;
            }

            const transport = parsedUrl.protocol === 'https:' ? https : http;
            const req = transport.get(parsedUrl, { timeout: 15000 }, (res) => {
                const code = res.statusCode || 0;
                if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
                    res.resume();
                    if (redirectsLeft <= 0) {
                        reject(new Error('Too many HTTP redirects while downloading artifact'));
                        return;
                    }
                    const nextUrl = new URL(res.headers.location, parsedUrl).toString();
                    this.httpGetBinary(nextUrl, redirectsLeft - 1).then(resolve, reject);
                    return;
                }

                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer | string) => {
                    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                });
                res.on('end', () => {
                    const buffer = Buffer.concat(chunks);
                    const contentType = String(res.headers['content-type'] || '').toLowerCase();
                    if (code >= 200 && code < 300) {
                        if (buffer.length === 0) {
                            reject(new Error('Artifact response body is empty'));
                            return;
                        }
                        if (contentType.includes('text/html')) {
                            reject(new Error('Received HTML response instead of binary artifact'));
                            return;
                        }
                        resolve(buffer);
                    } else {
                        reject(new Error(`HTTP ${code}`));
                    }
                });
            });

            req.on('error', err => reject(err));
            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Artifact download timed out'));
            });
        });
    }

    /**
     * Generic HTTP request wrapper using native Node.js http module.
     */
    private httpRequest(options: http.RequestOptions, bodyData?: string): Promise<any> {
        return new Promise((resolve, reject) => {
            const req = http.request({ ...options, timeout: 10000 }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                        try {
                            resolve(JSON.parse(data));
                        } catch {
                            resolve(data);
                        }
                    } else {
                        try {
                            const parsed = JSON.parse(data);
                            reject(new Error(parsed.detail || parsed.message || `HTTP ${res.statusCode}`));
                        } catch {
                            reject(new Error(`HTTP ${res.statusCode}: ${data || res.statusMessage}`));
                        }
                    }
                });
            });

            req.on('error', err => reject(err));
            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Request timed out'));
            });

            if (bodyData) {
                req.write(bodyData);
            }
            req.end();
        });
    }
}
