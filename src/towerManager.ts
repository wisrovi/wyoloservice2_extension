import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as http from 'http';
import * as https from 'https';
import * as crypto from 'crypto';
import { spawn } from 'child_process';

export interface TowerSettings {
    controlHost: string;
    controlPort: number;
    mlflowHost: string;
    mlflowPort: number;
    towerPort: number;
    soundEnabled: boolean;
    discreteMode: boolean;
    demoButtonVisible: boolean;
    wpokemonHookUrl: string;
    cdnUrl: string;
}

function getNeuralForgeDir(): string {
    return path.join(os.homedir(), '.neuralforge');
}

export function getTowerBinaryPath(): string {
    const ext = process.platform === 'win32' ? '.exe' : '';
    return path.join(getNeuralForgeDir(), 'bin', `wtower${ext}`);
}

export function readTowerSettings(): TowerSettings {
    const cfg = vscode.workspace.getConfiguration('neuralforge');
    const controlHost = cfg.get<string>('controlHost', '192.168.1.71');
    return {
        controlHost,
        controlPort: cfg.get<number>('controlPort', 32442),
        mlflowHost: cfg.get<string>('mlflowHost', '192.168.10.252'),
        mlflowPort: cfg.get<number>('mlflowPort', 23435),
        towerPort: cfg.get<number>('tower.port', 48731),
        soundEnabled: cfg.get<boolean>('tower.soundEnabled', true),
        discreteMode: false,
        demoButtonVisible: cfg.get<boolean>('tower.demoButtonVisible', false),
        wpokemonHookUrl: cfg.get<string>('tower.wpokemonHookUrl', ''),
        cdnUrl: cfg.get<string>('tower.cdnUrl', 'https://wyoloservice2-tower-cdn.wisrovi-rodriguez.workers.dev'),
    };
}

export function syncTowerConfigFile(): TowerSettings {
    const settings = readTowerSettings();
    const dir = getNeuralForgeDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const cfgPath = path.join(dir, 'tower.json');
    fs.writeFileSync(cfgPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
    return settings;
}

function localHttpJson(port: number, reqPath: string, method: 'GET' | 'POST', bodyObj?: any, timeoutMs = 600): Promise<any> {
    return new Promise((resolve, reject) => {
        const payload = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: reqPath,
            method,
            timeout: timeoutMs,
            headers: payload ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
            } : {}
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                if ((res.statusCode || 500) >= 400) {
                    return reject(new Error(data || `HTTP ${res.statusCode}`));
                }
                try {
                    resolve(JSON.parse(data || '{}'));
                } catch {
                    resolve({ raw: data });
                }
            });
        });
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        req.on('error', reject);
        if (payload) {
            req.write(payload);
        }
        req.end();
    });
}

export async function isTowerRunning(port: number): Promise<boolean> {
    try {
        const res = await localHttpJson(port, '/health', 'GET', undefined, 500);
        return res?.status === 'ok';
    } catch {
        return false;
    }
}

function downloadFile(fileUrl: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const client = fileUrl.startsWith('https://') ? https : http;
        client.get(fileUrl, (res) => {
            if ((res.statusCode || 500) >= 300 && res.headers.location) {
                return downloadFile(res.headers.location, destPath).then(resolve, reject);
            }
            if ((res.statusCode || 500) >= 400) {
                return reject(new Error(`CDN HTTP ${res.statusCode}`));
            }
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            const file = fs.createWriteStream(destPath);
            res.pipe(file);
            file.on('finish', () => file.close(() => resolve()));
            file.on('error', reject);
        }).on('error', reject);
    });
}

export async function ensureTowerBinaryInstalled(context: vscode.ExtensionContext): Promise<string> {
    const dest = getTowerBinaryPath();
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });

    const assetName = process.platform === 'win32' ? 'wtower-win-x64.exe' : 'wtower-linux-x64';
    const bundled = path.join(context.extensionPath, 'bin', assetName);
    const settings = readTowerSettings();

    // 1. Prefer Cloudflare CDN manifest if configured and reachable.
    if (settings.cdnUrl) {
        try {
            const manifestUrl = `${settings.cdnUrl.replace(/\/+$/, '')}/version.json`;
            const tmpJson = `${dest}.version.json`;
            await downloadFile(manifestUrl, tmpJson);
            const manifest = JSON.parse(fs.readFileSync(tmpJson, 'utf-8'));
            fs.unlinkSync(tmpJson);
            const entry = process.platform === 'win32' ? manifest?.platforms?.['win-x64'] : manifest?.platforms?.['linux-x64'];
            if (entry?.url && entry?.sha256) {
                const needsDownload = !fs.existsSync(dest) ||
                    crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex') !== entry.sha256;
                if (needsDownload) {
                    const tmpBin = `${dest}.dl`;
                    await downloadFile(entry.url, tmpBin);
                    const gotHash = crypto.createHash('sha256').update(fs.readFileSync(tmpBin)).digest('hex');
                    if (gotHash === entry.sha256) {
                        fs.chmodSync(tmpBin, 0o755);
                        fs.renameSync(tmpBin, dest);
                        return dest;
                    }
                    fs.unlinkSync(tmpBin);
                } else {
                    return dest;
                }
            }
        } catch {
            // Fall back to bundled binary when offline/air-gapped.
        }
    }

    // 2. Fallback to bundled VSIX binary.
    if (fs.existsSync(bundled)) {
        const bundledHash = crypto.createHash('sha256').update(fs.readFileSync(bundled)).digest('hex');
        const curHash = fs.existsSync(dest)
            ? crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex')
            : '';
        if (bundledHash !== curHash) {
            fs.copyFileSync(bundled, dest);
            if (process.platform !== 'win32') {
                fs.chmodSync(dest, 0o755);
            }
        }
        return dest;
    }

    if (fs.existsSync(dest)) {
        return dest;
    }
    throw new Error(`NeuralForge Tower binary not found at ${dest} or ${bundled}`);
}

export async function startTowerDaemon(context: vscode.ExtensionContext): Promise<boolean> {
    const settings = syncTowerConfigFile();
    if (await isTowerRunning(settings.towerPort)) {
        await localHttpJson(settings.towerPort, '/config', 'POST', settings, 1000).catch(() => {});
        return true;
    }
    const binPath = await ensureTowerBinaryInstalled(context);
    const child = spawn(binPath, ['--port', String(settings.towerPort)], {
        detached: true,
        stdio: 'ignore',
        env: process.env,
    });
    child.unref();

    for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (await isTowerRunning(settings.towerPort)) {
            return true;
        }
    }
    return false;
}

export async function dispatchTrainingViaTowerIfAlive(
    yamlContent: string,
    filename: string
): Promise<{ handled: boolean; study_id?: string; message?: string; error?: string }> {
    const settings = readTowerSettings();
    if (!(await isTowerRunning(settings.towerPort))) {
        return { handled: false };
    }
    try {
        const res = await localHttpJson(
            settings.towerPort,
            '/train',
            'POST',
            { yaml: yamlContent, filename, origin: 'vscode' },
            15000
        );
        if (res?.study_id) {
            return {
                handled: true,
                study_id: res.study_id,
                message: `Dispatched via NeuralForge Tower. Study ID: ${res.study_id}`
            };
        }
        return { handled: true, error: res?.detail || 'Tower failed to dispatch training' };
    } catch (err: any) {
        return { handled: true, error: err?.message || 'Tower /train error' };
    }
}

export function initTowerLifecycle(context: vscode.ExtensionContext): void {
    const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    statusItem.command = 'neuralforge.tower.menu';
    statusItem.show();
    context.subscriptions.push(statusItem);

    const refreshStatusBar = async () => {
        const settings = readTowerSettings();
        const up = await isTowerRunning(settings.towerPort);
        statusItem.text = up ? '$(organization) wTower: On' : '$(organization) wTower: Off';
        statusItem.tooltip = up
            ? `NeuralForge Tower running on 127.0.0.1:${settings.towerPort} (click for options)`
            : 'NeuralForge Tower stopped (click to start or install)';
    };

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(async (e) => {
            if (e.affectsConfiguration('neuralforge')) {
                const settings = syncTowerConfigFile();
                if (await isTowerRunning(settings.towerPort)) {
                    await localHttpJson(settings.towerPort, '/config', 'POST', settings, 1000).catch(() => {});
                }
                void refreshStatusBar();
            }
        }),
        vscode.commands.registerCommand('neuralforge.tower.start', async () => {
            try {
                const ok = await startTowerDaemon(context);
                void refreshStatusBar();
                vscode.window.showInformationMessage(ok ? 'NeuralForge Tower started in background.' : 'NeuralForge Tower launched.');
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to start NeuralForge Tower: ${err?.message || err}`);
            }
        }),
        vscode.commands.registerCommand('neuralforge.tower.stop', async () => {
            const settings = readTowerSettings();
            await localHttpJson(settings.towerPort, '/shutdown', 'POST', {}, 1000).catch(() => {});
            setTimeout(() => void refreshStatusBar(), 400);
        }),
        vscode.commands.registerCommand('neuralforge.tower.menu', async () => {
            const settings = readTowerSettings();
            const up = await isTowerRunning(settings.towerPort);
            const picks = up
                ? ['Restart NeuralForge Tower', 'Stop NeuralForge Tower', 'Sync Settings Now', '🔥 Send Smoke Test (Prueba de Flama)']
                : ['Start NeuralForge Tower', 'Install / Update Binary', '🔥 Send Smoke Test (Prueba de Flama)'];
            const chosen = await vscode.window.showQuickPick(picks, { placeHolder: 'NeuralForge Tower Daemon' });
            if (!chosen) return;
            if (chosen.startsWith('Start')) {
                await vscode.commands.executeCommand('neuralforge.tower.start');
            } else if (chosen.startsWith('Stop')) {
                await vscode.commands.executeCommand('neuralforge.tower.stop');
            } else if (chosen.startsWith('Restart')) {
                await vscode.commands.executeCommand('neuralforge.tower.stop');
                setTimeout(() => void vscode.commands.executeCommand('neuralforge.tower.start'), 600);
            } else if (chosen.startsWith('Install')) {
                const p = await ensureTowerBinaryInstalled(context);
                vscode.window.showInformationMessage(`NeuralForge Tower installed at ${p}`);
            } else if (chosen.startsWith('Sync')) {
                const s = syncTowerConfigFile();
                await localHttpJson(s.towerPort, '/config', 'POST', s, 1000).catch(() => {});
                vscode.window.showInformationMessage('NeuralForge Tower settings synced.');
            } else if (chosen.includes('Smoke Test')) {
                await vscode.commands.executeCommand('neuralforge.sendSmokeTest');
            }
        })
    );

    // Startup check on VS Code activation
    void (async () => {
        const settings = syncTowerConfigFile();
        const up = await isTowerRunning(settings.towerPort);
        await refreshStatusBar();
        if (up) {
            await localHttpJson(settings.towerPort, '/config', 'POST', settings, 1000).catch(() => {});
            return;
        }
        const cfg = vscode.workspace.getConfiguration('neuralforge');
        const mode = cfg.get<string>('tower.startupMode', 'ask');
        if (mode === 'auto') {
            await startTowerDaemon(context).catch(() => {});
            await refreshStatusBar();
        } else if (mode === 'ask') {
            const ans = await vscode.window.showInformationMessage(
                'NeuralForge Tower is not running. Start it in background?',
                'Start',
                'Always Auto',
                'Later'
            );
            if (ans === 'Always Auto') {
                await cfg.update('tower.startupMode', 'auto', vscode.ConfigurationTarget.Global);
                await startTowerDaemon(context).catch(() => {});
                await refreshStatusBar();
            } else if (ans === 'Start') {
                await startTowerDaemon(context).catch(() => {});
                await refreshStatusBar();
            }
        }
    })();
}
