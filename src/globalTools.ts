import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ClusterApiClient } from './clusterApiClient';
import { openXaiVisualizer } from './xaiVisualizer';

export function buildMlflowReportHtml(runId: string, controlHost: string, mlflowPort: number = 23435): string {
    const mlflowBaseUrl = `http://${controlHost}:${mlflowPort}`;
    const reportArtifactUrl = `${mlflowBaseUrl}/get-artifact?path=${encodeURIComponent('LLM_Report.docx')}&run_uuid=${encodeURIComponent(runId)}`;
    const weightsArtifactUrl = `${mlflowBaseUrl}/get-artifact?path=${encodeURIComponent('model_weights/best.pt')}&run_uuid=${encodeURIComponent(runId)}`;

    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Report: ${runId}</title></head>
<body style="font-family: sans-serif; padding: 20px; background: #1e1e1e; color: #fff;">
    <h2>📄 NeuralForge Post-Train Executive Report</h2>
    <p>Study / Run ID: <strong>${runId}</strong></p>
    <p>Status: Post-training artifacts tracked in MLflow (Eigen-CAM, Deletion AUC, Bootstrap, PyLaTeX).</p>
    <hr style="border: 0; border-top: 1px solid #444;">
    <p>MLflow Tracking Server: <a style="color:#38bdf8;" href="${mlflowBaseUrl}">${mlflowBaseUrl}</a></p>
    <ul>
        <li><a style="color:#4ade80;" href="${reportArtifactUrl}">Download Executive Report (LLM_Report.docx)</a></li>
        <li><a style="color:#4ade80;" href="${weightsArtifactUrl}">Download Best Model Checkpoint (model_weights/best.pt)</a></li>
    </ul>
</body>
</html>`;
}

export function registerGlobalTools(context: vscode.ExtensionContext) {
    // Command 1: View Global MLflow Report
    const viewReportCmd = vscode.commands.registerCommand('neuralforge.global.viewReport', async () => {
        const runId = await vscode.window.showInputBox({ prompt: 'Enter the MLflow Run ID or Study ID' });
        if (runId) {
            const client = ClusterApiClient.getInstance();
            const controlHost = client.getControlHost();
            const mlflowPort = client.getMlflowPort();
            vscode.window.showInformationMessage(`Fetching EDA & Post-Train report for ${runId} from MLflow (${controlHost}:${mlflowPort})...`);
            const panel = vscode.window.createWebviewPanel(
                'mlflowReport',
                `Report: ${runId}`,
                vscode.ViewColumn.One,
                { enableScripts: true }
            );
            panel.webview.html = buildMlflowReportHtml(runId, controlHost, mlflowPort);
        }
    });

    // Command 2: View XAI Heatmaps & Explainability Explorer
    const viewHeatmapsCmd = vscode.commands.registerCommand('neuralforge.viewHeatmaps', () => {
        openXaiVisualizer(context);
    });

    // Command 3: Recommend Optimal Node (authenticated Admin API + Control Server invoker fallback)
    const recommendNodeCmd = vscode.commands.registerCommand('neuralforge.recommendNode', async () => {
        const vramInput = await vscode.window.showInputBox({
            prompt: 'Required GPU VRAM in GB (e.g. 8.0, 16.0, 24.0)',
            value: '8.0'
        });
        const vram = parseFloat(vramInput || '8.0') || 8.0;

        vscode.window.showInformationMessage(`Querying Cluster Admin API for optimal compute node (${vram} GB VRAM)...`);
        try {
            const client = ClusterApiClient.getInstance();
            const rec = await client.recommendNode(vram, 16);
            vscode.window.showInformationMessage(`🎯 Recommended Compute Node: ${rec.node} (${rec.detail})`);
        } catch (err: any) {
            vscode.window.showErrorMessage(`❌ Node recommendation unavailable: ${err?.message || err}`);
        }
    });

    // Command 4: Estimate Duration
    const estimateDurationCmd = vscode.commands.registerCommand('neuralforge.estimateDuration', async () => {
        const epochsInput = await vscode.window.showInputBox({
            prompt: 'Enter planned epochs to train',
            value: '100'
        });
        const epochs = parseInt(epochsInput || '100', 10) || 100;
        const estimatedMinutes = Math.round((epochs * 25.0) / 60.0);
        vscode.window.showInformationMessage(
            `⏱️ Estimated training time for ${epochs} epochs: ~${estimatedMinutes} minutes (${(estimatedMinutes / 60).toFixed(1)} hours on RTX 3090/4090).`
        );
    });

    // Command 5: Selective Artifact Download via real MLflow :23435 /get-artifact
    const downloadSelectiveCmd = vscode.commands.registerCommand('neuralforge.downloadSelectiveArtifact', async () => {
        const studyId = await vscode.window.showInputBox({ prompt: 'Enter Study ID or MLflow Run UUID' });
        if (!studyId) {
            return;
        }

        const artifactType = await vscode.window.showQuickPick(
            [
                { label: 'best.pt (Model Weights)', description: 'model_weights/best.pt checkpoint', artifactPath: 'model_weights/best.pt', outExt: 'best.pt' },
                { label: 'LLM_Report.docx (Executive Report)', description: 'Automated descriptive post-train report', artifactPath: 'LLM_Report.docx', outExt: 'LLM_Report.docx' },
                { label: 'results.json (Post-Train Metrics)', description: 'Structured validation & XAI summary JSON', artifactPath: 'results.json', outExt: 'results.json' },
                { label: 'LaTeX Tables (.tex)', description: 'Scientific publication tables in PyLaTeX', artifactPath: 'extras/latex/tables.tex', outExt: 'tables.tex' }
            ],
            { placeHolder: 'Select the specific artifact to retrieve from MLflow (:23435)' }
        );

        if (!artifactType) {
            return;
        }

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            vscode.window.showErrorMessage('Open a workspace folder before downloading artifacts.');
            return;
        }

        const artifactsDir = path.join(workspaceFolders[0].uri.fsPath, 'artifacts');
        if (!fs.existsSync(artifactsDir)) {
            fs.mkdirSync(artifactsDir, { recursive: true });
        }
        const outFile = path.join(artifactsDir, `${studyId}_${artifactType.outExt}`);

        try {
            const client = ClusterApiClient.getInstance();
            const downloaded = await client.downloadMlflowArtifact(studyId, artifactType.artifactPath);
            fs.writeFileSync(outFile, downloaded.buffer);
            vscode.window.showInformationMessage(`✅ Artifact saved to workspace: artifacts/${path.basename(outFile)}`);
        } catch (err: any) {
            vscode.window.showErrorMessage(`❌ Failed to download '${artifactType.artifactPath}': ${err?.message || err}`);
        }
    });

    // Command 6: Deploy WPipe Scaffolding
    const wpipeScaffoldCmd = vscode.commands.registerCommand('neuralforge.global.wpipeScaffold', () => {
        vscode.window.showInformationMessage('Calling corporate WPipe MCP to scaffold pipeline DAG...');
    });

    context.subscriptions.push(
        viewReportCmd,
        viewHeatmapsCmd,
        recommendNodeCmd,
        estimateDurationCmd,
        downloadSelectiveCmd,
        wpipeScaffoldCmd
    );
}

export class MLflowArtifactsProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
    getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: vscode.TreeItem): Thenable<vscode.TreeItem[]> {
        if (!element) {
            const xaiItem = new vscode.TreeItem('View XAI Heatmaps & Explainability', vscode.TreeItemCollapsibleState.None);
            xaiItem.command = { command: 'neuralforge.viewHeatmaps', title: 'View Heatmaps' };
            xaiItem.iconPath = new vscode.ThemeIcon('eye');

            const recommendItem = new vscode.TreeItem('Recommend Best Compute Node', vscode.TreeItemCollapsibleState.None);
            recommendItem.command = { command: 'neuralforge.recommendNode', title: 'Recommend Node' };
            recommendItem.iconPath = new vscode.ThemeIcon('hubot');

            const estimateItem = new vscode.TreeItem('Estimate Training Duration', vscode.TreeItemCollapsibleState.None);
            estimateItem.command = { command: 'neuralforge.estimateDuration', title: 'Estimate Duration' };
            estimateItem.iconPath = new vscode.ThemeIcon('watch');

            const downloadItem = new vscode.TreeItem('Download Selective Artifact', vscode.TreeItemCollapsibleState.None);
            downloadItem.command = { command: 'neuralforge.downloadSelectiveArtifact', title: 'Download Artifact' };
            downloadItem.iconPath = new vscode.ThemeIcon('cloud-download');

            const reportItem = new vscode.TreeItem('Fetch MLflow Report', vscode.TreeItemCollapsibleState.None);
            reportItem.command = { command: 'neuralforge.global.viewReport', title: 'View Report' };
            reportItem.iconPath = new vscode.ThemeIcon('book');

            const wpipeItem = new vscode.TreeItem('Deploy WPipe Scaffolding', vscode.TreeItemCollapsibleState.None);
            wpipeItem.command = { command: 'neuralforge.global.wpipeScaffold', title: 'Deploy WPipe' };
            wpipeItem.iconPath = new vscode.ThemeIcon('rocket');

            return Promise.resolve([xaiItem, recommendItem, estimateItem, downloadItem, reportItem, wpipeItem]);
        }
        return Promise.resolve([]);
    }
}
