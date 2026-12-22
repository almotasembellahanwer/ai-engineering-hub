import { execFile } from 'node:child_process';

const dialogScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Choose a repo folder'
$dialog.ShowNewFolderButton = $false
if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
$owner.Dispose()
`;

export function pickFolder() {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-NonInteractive', '-Command', dialogScript], { windowsHide: true }, (error, stdout) => {
      if (error) return reject(error);
      const chosen = stdout.trim();
      resolve(chosen ? { path: chosen } : { cancelled: true });
    });
  });
}
