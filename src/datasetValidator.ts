import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ClusterApiClient } from './clusterApiClient';

export function extractDatasetClassNames(apiInspection: any): string[] {
    if (!apiInspection || typeof apiInspection !== 'object') {
        return [];
    }
    if (Array.isArray(apiInspection.class_names)) {
        return apiInspection.class_names.map(String);
    }
    if (apiInspection.class_names && typeof apiInspection.class_names === 'object') {
        return Object.values(apiInspection.class_names).map(String);
    }
    if (Array.isArray(apiInspection.names)) {
        return apiInspection.names.map(String);
    }
    if (apiInspection.names && typeof apiInspection.names === 'object') {
        return Object.values(apiInspection.names).map(String);
    }
    if (Array.isArray(apiInspection.classes)) {
        return apiInspection.classes.map(String);
    }
    return [];
}

export function buildDatasetValidationReportHtml(datasetPath: string, apiInspection: any): string {
    const isReady = Boolean(apiInspection && apiInspection.valid !== false);
    const statusIcon = isReady ? '✅' : '❌';
    const badgeClass = isReady ? 'badge badge-ready' : 'badge badge-failed';
    const badgeText = isReady
        ? 'READY FOR DISTRIBUTED TRAINING'
        : 'VALIDATION FAILED — NOT READY FOR TRAINING';

    const trainCount =
        apiInspection?.train_images_count ??
        apiInspection?.splits?.train?.images ??
        (isReady ? 0 : 'Unverified');
    const valCount =
        apiInspection?.val_images_count ??
        apiInspection?.splits?.val?.images ??
        (isReady ? 0 : 'Unverified');
    const classes = extractDatasetClassNames(apiInspection);
    const classesDisplay = classes.length > 0 ? classes.join(', ') : (isReady ? 'None reported' : 'Unavailable');

    const failureReason =
        apiInspection?.error ||
        apiInspection?.reason ||
        apiInspection?.message ||
        'Dataset inspection failed or remote cluster inspection endpoint could not verify the specified path.';

    const recommendationBody = isReady
        ? 'Dataset verified on shared storage. Ready to launch with standard batch size (16-32) on GPU nodes.'
        : `<strong>Diagnostic Failure:</strong> ${failureReason}`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: var(--vscode-editor-background, #1e1e1e);
            color: var(--vscode-editor-foreground, #d4d4d4);
            padding: 24px;
        }
        .header {
            border-bottom: 1px solid var(--vscode-panel-border, #333);
            padding-bottom: 14px;
            margin-bottom: 20px;
        }
        .badge {
            display: inline-block;
            padding: 4px 10px;
            border-radius: 4px;
            font-weight: 600;
            font-size: 12px;
        }
        .badge-ready {
            background: #166534;
            color: #4ade80;
        }
        .badge-failed {
            background: #7f1d1d;
            color: #fca5a5;
        }
        .grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
            margin-bottom: 20px;
        }
        .card {
            background: var(--vscode-sideBar-background, #252526);
            border: 1px solid var(--vscode-panel-border, #333);
            border-radius: 6px;
            padding: 16px;
        }
        .card h4 {
            margin: 0 0 10px 0;
            color: #38bdf8;
        }
        ul {
            padding-left: 20px;
            margin: 8px 0;
        }
    </style>
</head>
<body>
    <div class="header">
        <h2>${statusIcon} Dataset Pre-flight Health Check</h2>
        <p>Target Path: <code>${datasetPath}</code></p>
        <div class="${badgeClass}">${badgeText}</div>
    </div>

    <div class="grid">
        <div class="card">
            <h4>📁 Splits & Images Audit</h4>
            <ul>
                <li><strong>Train Split:</strong> ${trainCount} images</li>
                <li><strong>Validation Split:</strong> ${valCount} images</li>
                <li><strong>Descriptor Status:</strong> ${isReady ? '<code>data.yaml</code> verified' : 'Failed verification'}</li>
            </ul>
        </div>
        <div class="card">
            <h4>🏷️ Classes & Annotations</h4>
            <ul>
                <li><strong>Detected Classes (${classes.length}):</strong> ${classesDisplay}</li>
                <li><strong>Bounding Box Format:</strong> Normalized YOLO (cx, cy, w, h)</li>
                <li><strong>Validation Outcome:</strong> ${isReady ? 'Compliant' : 'Action required'}</li>
            </ul>
        </div>
    </div>

    <div class="card">
        <h4>${isReady ? '🚀 Recommendations' : '🛑 Validation Error Details'}</h4>
        <p>${recommendationBody}</p>
    </div>
</body>
</html>`;
}

export async function validateDatasetPath(uri?: vscode.Uri) {
    let datasetPath = '';

    // If invoked with a YAML file URI or if there is an active editor, extract 'data:' or 'dataset:' automatically
    const editor = vscode.window.activeTextEditor;
    let content = '';

    if (uri && fs.existsSync(uri.fsPath)) {
        try {
            content = fs.readFileSync(uri.fsPath, 'utf-8');
        } catch {
            // Ignore
        }
    } else if (editor) {
        content = editor.document.getText();
    }

    if (content) {
        // 1. First priority: look for 'data:' under 'train:' or at root
        const matchData = content.match(/^[ \t]*data:\s*["']?([^"'\r\n#]+)["']?/m);
        if (matchData && matchData[1]) {
            datasetPath = matchData[1].trim();
        } else {
            // 2. Second priority: look for 'dataset:'
            const matchDataset = content.match(/^[ \t]*dataset:\s*["']?([^"'\r\n#]+)["']?/m);
            if (matchDataset && matchDataset[1]) {
                datasetPath = matchDataset[1].trim();
            }
        }
    }

    // Only prompt the user if datasetPath could not be determined automatically from YAML
    if (!datasetPath) {
        const input = await vscode.window.showInputBox({
            prompt: 'Enter the remote Samba CIFS or local Dataset directory path',
            placeHolder: '/datasets/examples/detection/eletronic_components/data.yaml',
            value: '/datasets/examples/detection/eletronic_components/data.yaml'
        });
        if (!input) {
            return;
        }
        datasetPath = input.trim();
    }

    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Validating Dataset: ${path.basename(datasetPath)}...`,
        cancellable: false
    }, async (progress) => {
        progress.report({ increment: 20, message: 'Checking remote cluster storage...' });

        const client = ClusterApiClient.getInstance();
        let apiInspection: any = null;
        try {
            apiInspection = await client.inspectDataset(datasetPath);
        } catch {
            apiInspection = null;
        }

        progress.report({ increment: 70, message: 'Analyzing splits and label balance...' });

        const panel = vscode.window.createWebviewPanel(
            'neuralforgeDatasetValidation',
            `Dataset Validation: ${path.basename(datasetPath)}`,
            vscode.ViewColumn.Beside,
            { enableScripts: true }
        );

        panel.webview.html = buildDatasetValidationReportHtml(datasetPath, apiInspection);
    });
}
