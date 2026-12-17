import * as vscode from 'vscode';
import { ClusterApiClient } from './clusterApiClient';

interface XaiPayload {
    deletionAuc: string;
    insertionAuc: string;
    adversarialRetention: string;
    fitness: string;
    runId: string;
    images: Array<{ name: string; dataUri: string }>;
}

export function openXaiVisualizer(context: vscode.ExtensionContext, initialStudyId?: string) {
    if (!initialStudyId) {
        vscode.window
            .showInputBox({
                prompt: 'Enter NeuralForge Study ID or MLflow Run UUID to inspect real XAI Eigen-CAM artifacts',
                placeHolder: 'e.g. d745c929-8220-4679-b4a0-3dbae51663b4'
            })
            .then(studyId => {
                if (studyId) {
                    void renderXaiPanel(context, studyId.trim());
                }
            });
    } else {
        void renderXaiPanel(context, initialStudyId.trim());
    }
}

async function fetchRealXaiData(studyId: string): Promise<XaiPayload> {
    const client = ClusterApiClient.getInstance();
    let deletionAuc = 'N/A';
    let insertionAuc = 'N/A';
    let adversarialRetention = 'N/A';
    let fitness = 'N/A';
    let runId = studyId;
    const images: Array<{ name: string; dataUri: string }> = [];

    try {
        const metricsList = await client.fetchStudyMetrics(studyId);
        if (Array.isArray(metricsList) && metricsList.length > 0) {
            const m = metricsList[0];
            const val = m?.fitness ?? m?.best_value ?? m?.['metrics/accuracy_top1'] ?? m?.['metrics/mAP50-95(B)'];
            if (typeof val === 'number') {
                fitness = val.toFixed(4);
            }
        }
    } catch {
        // Non-fatal
    }

    try {
        const qx = await client.downloadMlflowArtifact(studyId, 'extras/quantitative_xai/xai_validation_results.json');
        runId = qx.runId;
        const parsed = JSON.parse(qx.buffer.toString('utf8'));
        const dAuc = parsed.deletion_auc ?? parsed['Deletion AUC Score'];
        const iAuc = parsed.insertion_auc ?? parsed['Insertion AUC Score'];
        if (typeof dAuc === 'number') deletionAuc = dAuc.toFixed(4);
        if (typeof iAuc === 'number') insertionAuc = iAuc.toFixed(4);
    } catch {
        // Non-fatal
    }

    try {
        const adv = await client.downloadMlflowArtifact(studyId, 'extras/adversarial/adversarial_results.json');
        runId = adv.runId;
        const parsed = JSON.parse(adv.buffer.toString('utf8'));
        const ret = parsed.adversarial_accuracy ?? parsed.retention;
        if (typeof ret === 'number') adversarialRetention = ret.toFixed(4);
    } catch {
        // Non-fatal
    }

    for (const folder of ['extras/model_focus', 'extras/xai', 'xai']) {
        try {
            const listed = await client.listMlflowArtifacts(studyId, folder);
            if (listed.runId) runId = listed.runId;
            const imgFiles = listed.files
                .filter(f => !f.is_dir && /\.(png|jpe?g|webp)$/i.test(f.path))
                .slice(0, 6);
            for (const f of imgFiles) {
                try {
                    const dl = await client.downloadMlflowArtifact(runId, f.path);
                    const ext = f.path.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
                    images.push({
                        name: f.path.split('/').pop() || f.path,
                        dataUri: `data:image/${ext};base64,${dl.buffer.toString('base64')}`
                    });
                } catch {
                    // skip failed image
                }
            }
            if (images.length > 0) break;
        } catch {
            // try next folder
        }
    }

    return { deletionAuc, insertionAuc, adversarialRetention, fitness, runId, images };
}

async function renderXaiPanel(context: vscode.ExtensionContext, studyId: string) {
    const panel = vscode.window.createWebviewPanel(
        'neuralforgeXAI',
        `XAI Explorer: ${studyId.slice(0, 12)}`,
        vscode.ViewColumn.One,
        { enableScripts: true, retainContextWhenHidden: true }
    );

    panel.webview.html = `<html><body style="font-family:sans-serif;padding:24px;color:var(--vscode-editor-foreground);"><h3>Loading real MLflow XAI & Eigen-CAM telemetry for ${studyId}...</h3></body></html>`;
    const payload = await fetchRealXaiData(studyId);
    panel.webview.html = getXaiWebviewContent(studyId, payload);

    panel.webview.onDidReceiveMessage(message => {
        switch (message.command) {
            case 'downloadWeights':
                void vscode.commands.executeCommand('neuralforge.downloadModelWeights', studyId);
                break;
            case 'downloadReport':
                void vscode.commands.executeCommand('neuralforge.downloadExecutiveReport', studyId);
                break;
        }
    });
}

function getXaiWebviewContent(studyId: string, data: XaiPayload): string {
    const galleryHtml = data.images.length
        ? data.images
              .map(
                  img => `
            <div class="heatmap-card">
                <img src="${img.dataUri}" alt="${img.name}" style="width:100%;height:200px;object-fit:contain;background:#0b1120;display:block;" />
                <div class="heatmap-meta">
                    <p class="heatmap-title">${img.name}</p>
                    <p class="heatmap-sub">MLflow Run: ${data.runId.slice(0, 8)}</p>
                </div>
            </div>`
              )
              .join('')
        : '<p style="color:var(--vscode-descriptionForeground);">No Eigen-CAM images found in MLflow extras/model_focus or extras/xai for this run.</p>';

    const sliderSection =
        data.images.length >= 2
            ? `
        <div class="gallery-section" style="margin-bottom:24px;">
            <h3 style="margin:0 0 8px 0;">Interactive Eigen-CAM Comparison Slider</h3>
            <p style="margin:0 0 12px 0;font-size:12px;color:var(--vscode-descriptionForeground);">Drag slider to compare sample ${data.images[0].name} vs ${data.images[1].name}.</p>
            <div style="position:relative;max-width:560px;height:320px;background:#0b1120;border-radius:8px;overflow:hidden;border:1px solid var(--vscode-widget-border);">
                <img src="${data.images[0].dataUri}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;" />
                <img id="overlayImg" src="${data.images[1].dataUri}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;clip-path:inset(0 50% 0 0);" />
            </div>
            <input type="range" min="0" max="100" value="50" style="width:100%;max-width:560px;margin-top:10px;" oninput="document.getElementById('overlayImg').style.clipPath='inset(0 '+(100-this.value)+'% 0 0)'" />
        </div>`
            : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>NeuralForge AI XAI Explorer</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: var(--vscode-editor-background); color: var(--vscode-editor-foreground); padding: 24px; margin: 0; }
        .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 14px; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
        .title-badge { background: rgba(6, 182, 212, 0.16); color: #22d3ee; padding: 3px 9px; border-radius: 12px; font-size: 12px; font-weight: 600; margin-left: 8px; }
        .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 24px; }
        .metric-card { background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border); border-radius: 8px; padding: 14px; }
        .metric-label { font-size: 11px; color: var(--vscode-descriptionForeground); text-transform: uppercase; }
        .metric-value { font-size: 22px; font-weight: 700; margin: 6px 0; }
        .gallery-section { background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border); border-radius: 8px; padding: 18px; }
        .gallery-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
        .heatmap-card { border: 1px solid var(--vscode-widget-border); border-radius: 6px; overflow: hidden; background: var(--vscode-editor-background); }
        .heatmap-meta { padding: 10px 12px; }
        .heatmap-title { font-weight: 600; font-size: 12px; margin: 0 0 4px 0; word-break: break-all; }
        .heatmap-sub { font-size: 11px; color: var(--vscode-descriptionForeground); margin: 0; }
        button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 8px 14px; border-radius: 4px; cursor: pointer; font-weight: 600; }
        button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    </style>
</head>
<body>
    <div class="header">
        <div>
            <h2 style="margin:0;">NeuralForge AI — Real XAI & Eigen-CAM Explorer</h2>
            <p style="margin:4px 0 0 0;color:var(--vscode-descriptionForeground);font-size:12px;">
                Study: <strong>${studyId}</strong> &bull; Run: <strong>${data.runId}</strong>
                <span class="title-badge">Eigen-CAM • Zero-Mock MLflow</span>
            </p>
        </div>
        <div style="display:flex;gap:8px;">
            <button onclick="vscode.postMessage({command:'downloadWeights'})">Download best.pt</button>
            <button class="secondary" onclick="vscode.postMessage({command:'downloadReport'})">Download Report (PDF/DOCX/YAML)</button>
        </div>
    </div>

    <div class="metrics-grid">
        <div class="metric-card"><div class="metric-label">Deletion AUC</div><div class="metric-value">${data.deletionAuc}</div></div>
        <div class="metric-card"><div class="metric-label">Insertion AUC</div><div class="metric-value">${data.insertionAuc}</div></div>
        <div class="metric-card"><div class="metric-label">Adversarial Retention</div><div class="metric-value">${data.adversarialRetention}</div></div>
        <div class="metric-card"><div class="metric-label">Study Fitness</div><div class="metric-value">${data.fitness}</div></div>
    </div>

    ${sliderSection}

    <div class="gallery-section">
        <h3 style="margin:0 0 12px 0;">Extracted MLflow Eigen-CAM Heatmaps (${data.images.length})</h3>
        <div class="gallery-grid">${galleryHtml}</div>
    </div>

    <script>const vscode = acquireVsCodeApi();</script>
</body>
</html>`;
}
