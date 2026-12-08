import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const linuxTypes = new Set(['ata', 'sata', 'sas', 'nvme', 'usb']);
const windowsTypes = new Set(['ata', 'sata', 'sas', 'nvme', 'usb']);
const unknown = () =>
  new Error('Cannot prove directly attached encrypted storage.');
const token = (value) =>
  typeof value === 'string' && /^[a-z0-9_.:/ -]{4,200}$/i.test(value.trim())
    ? value.trim().toLowerCase()
    : null;

function evidence(disk, serial, unique) {
  const aliases = [token(serial), token(unique)].filter(Boolean);
  if (!disk || !aliases.length) throw unknown();
  return { disk, aliases };
}

export function linuxDiskEvidence(mounts, devices) {
  if (!Array.isArray(mounts) || mounts.length !== 1) throw unknown();
  const mount = mounts[0];
  if (
    !['ext4', 'xfs'].includes(mount?.fstype) ||
    !/^\d+:\d+$/.test(mount['maj:min'])
  )
    throw unknown();
  let current = Array.isArray(devices) && devices.length === 1 && devices[0];
  if (current?.type !== 'crypt' || current['maj:min'] !== mount['maj:min'])
    throw unknown();
  // Inverse tree: require exactly one ancestry chain (crypt -> disk or partition -> disk).
  const parent = (node) =>
    Array.isArray(node?.children) && node.children.length === 1
      ? node.children[0]
      : null;
  current = parent(current);
  if (current?.type === 'part') current = parent(current);
  if (
    current?.type !== 'disk' ||
    current.children?.length ||
    !/^\d+:\d+$/.test(current['maj:min']) ||
    !linuxTypes.has(current.tran?.toLowerCase())
  )
    throw unknown();
  return evidence(current['maj:min'], current.serial, current.wwn);
}

export function windowsDiskEvidence(data) {
  if (
    data?.bareMetal !== true ||
    data?.media !== true ||
    data?.privateAcl !== true ||
    data?.encrypted !== true ||
    !Number.isInteger(data.disk) ||
    data.disk < 0 ||
    !windowsTypes.has(data.bus?.toLowerCase()) ||
    !token(data.unique) ||
    !token(data.serial)
  )
    throw unknown();
  return evidence(String(data.disk), data.serial, data.unique);
}

const windowsAcl = [
  '$acl = Get-Acl -LiteralPath $env:MYOTO_CHECK_ROOT',
  '$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  '$allowed = @($me, "S-1-5-18", "S-1-5-32-544")',
  '$permissions = @($acl.Access | Where-Object { $_.AccessControlType -eq "Allow" })',
  '$foreign = @($permissions | Where-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -notin $allowed })',
  '$trustedOwner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -in $allowed',
  '$private = ($trustedOwner -and $permissions.Count -gt 0 -and $foreign.Count -eq 0)',
];

const windowsProbe = [
  '$ErrorActionPreference = "Stop"',
  '$system = @(Get-CimInstance -ClassName Win32_ComputerSystem)',
  '$guestMarker = "virtual|hyper-v|vmware|qemu|kvm|xen|virtualbox|hvm|parallels"',
  '$bare = ($system.Count -eq 1 -and $system[0].HypervisorPresent -eq $false -and $system[0].Manufacturer -and $system[0].Model -and ($system[0].Manufacturer + " " + $system[0].Model) -notmatch $guestMarker)',
  '$v = @(Get-Volume -FilePath $env:MYOTO_CHECK_ROOT)',
  'if ($v.Count -ne 1 -or -not $v[0].DriveLetter) { throw "Volume unknown" }',
  '$p = @(Get-Partition -Volume $v[0])',
  'if ($p.Count -ne 1) { throw "Partition unknown" }',
  '$d = @(Get-Disk -Number $p[0].DiskNumber)',
  'if ($d.Count -ne 1) { throw "Disk unknown" }',
  '$physical = @(Get-PhysicalDisk | Where-Object { $_.UniqueId -and $_.UniqueId -eq $d[0].UniqueId -and $_.SerialNumber -and $_.SerialNumber.Trim() -eq $d[0].SerialNumber.Trim() })',
  '$b = @(Get-BitLockerVolume -MountPoint ($v[0].DriveLetter + ":"))',
  ...windowsAcl,
  '$proof = @{bareMetal=($bare -and [string]$d[0].FriendlyName -and [string]$d[0].FriendlyName -notmatch $guestMarker); privateAcl=$private; media=($physical.Count -eq 1); encrypted=($b.Count -eq 1 -and [string]$b[0].ProtectionStatus -eq "On" -and [string]$b[0].VolumeStatus -eq "FullyEncrypted"); disk=[int]$d[0].Number; bus=[string]$d[0].BusType; unique=[string]$d[0].UniqueId; serial=[string]$d[0].SerialNumber}',
  '$proof | ConvertTo-Json -Compress',
].join('; ');

async function runWindows(root, script, run, options) {
  const windows = process.env.SystemRoot;
  if (!windows) throw unknown();
  return run(
    join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      ...options,
      env: { SystemRoot: windows, WINDIR: windows, MYOTO_CHECK_ROOT: root },
    },
  );
}

async function assertPrivatePosixDirectory(root) {
  const info = await stat(root);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error('Storage directory is not private to the current runner.');
}

export async function assertPrivateDirectory(root) {
  if (process.platform !== 'win32') return assertPrivatePosixDirectory(root);
  try {
    const { stdout } = await runWindows(
      root,
      [
        '$ErrorActionPreference = "Stop"',
        ...windowsAcl,
        '$private | ConvertTo-Json',
      ].join('; '),
      exec,
      { timeout: 8000, maxBuffer: 4096, windowsHide: true },
    );
    if (JSON.parse(stdout) === true) return;
  } catch {
    // Do not log account names or paths from operating system failures.
  }
  throw new Error('Storage directory is not private to the current runner.');
}

export async function inspectStorageVolume(
  root,
  { platform = process.platform, run = exec } = {},
) {
  const options = { timeout: 8000, maxBuffer: 32768, windowsHide: true };
  try {
    if (platform === 'linux') {
      const opts = { ...options, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } };
      await assertPrivatePosixDirectory(root);
      // A guest's disk inventory cannot establish underlying physical media.
      const bareMetal = await run(
        '/usr/bin/systemd-detect-virt',
        ['--quiet'],
        opts,
      ).then(
        () => false,
        (error) => error.code === 1,
      );
      if (!bareMetal) throw unknown();
      const { stdout: mountText } = await run(
        '/usr/bin/findmnt',
        ['--json', '--target', root, '--output', 'SOURCE,FSTYPE,MAJ:MIN'],
        opts,
      );
      const { filesystems } = JSON.parse(mountText);
      const source = filesystems?.[0]?.source;
      if (
        typeof source !== 'string' ||
        !/^\/dev\/[a-z0-9_./+-]+$/i.test(source)
      )
        throw unknown();
      const { stdout: deviceText } = await run(
        '/usr/bin/lsblk',
        [
          '--inverse',
          '--json',
          '--output',
          'NAME,TYPE,MAJ:MIN,TRAN,SERIAL,WWN',
          '--',
          source,
        ],
        opts,
      );
      return linuxDiskEvidence(
        filesystems,
        JSON.parse(deviceText).blockdevices,
      );
    }
    if (platform === 'win32') {
      const { stdout } = await runWindows(root, windowsProbe, run, options);
      return windowsDiskEvidence(JSON.parse(stdout));
    }
  } catch {
    // Subprocess output contains local device and path metadata; do not surface it.
    throw unknown();
  }
  throw unknown();
}

export async function independentStorageVolumes(
  primary,
  backup,
  inspect = inspectStorageVolume,
) {
  if (primary === backup) return false;
  const [left, right] = await Promise.all([inspect(primary), inspect(backup)]);
  if (
    !left?.disk ||
    !right?.disk ||
    !Array.isArray(left.aliases) ||
    !left.aliases.length ||
    !Array.isArray(right.aliases) ||
    !right.aliases.length
  )
    throw unknown();
  return (
    left.disk !== right.disk &&
    !left.aliases.some((value) => right.aliases.includes(value))
  );
}
