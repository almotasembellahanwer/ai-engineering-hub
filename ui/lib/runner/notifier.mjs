const script = [
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$icon = New-Object System.Windows.Forms.NotifyIcon',
  '$icon.Icon = [System.Drawing.SystemIcons]::Information',
  '$icon.Visible = $true',
  '$icon.ShowBalloonTip(10000, $env:ASK_ME_TITLE, $env:ASK_ME_BODY, [System.Windows.Forms.ToolTipIcon]::Info)',
  'Start-Sleep -Seconds 11',
  '$icon.Dispose()',
].join('; ');

const pick = (env, names) => Object.fromEntries(names.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));

export function createNotifier({ execFile, platform = process.platform, env = process.env }) {
  return {
    notify({ title, body }) {
      if (platform !== 'win32') return false;
      const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], {
        windowsHide: true,
        env: { ...pick(env, ['PATH', 'Path', 'SystemRoot']), ASK_ME_TITLE: String(title).slice(0, 63), ASK_ME_BODY: String(body).slice(0, 250) },
      }, () => {});
      child?.unref?.();
      return true;
    },
  };
}

export const silentNotifier = { notify: () => false };
