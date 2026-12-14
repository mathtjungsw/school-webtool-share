[CmdletBinding()]
param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'firebase-staff-import.cjs'
if (-not $Apply) {
  & node $scriptPath
  exit $LASTEXITCODE
}
$secret = Read-Host '학교 공통 비밀번호를 입력하세요' -AsSecureString
if ($secret.Length -lt 8) { throw '비밀번호 길이를 확인하세요.' }
$start = [System.Diagnostics.ProcessStartInfo]::new()
$start.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$start.Arguments = '"' + $scriptPath + '" --apply'
$start.UseShellExecute = $false
$start.RedirectStandardInput = $true
$start.StandardInputEncoding = [System.Text.UTF8Encoding]::new($false)
$start.CreateNoWindow = $true
$process = [System.Diagnostics.Process]::Start($start)
try {
  $process.StandardInput.WriteLine([System.Net.NetworkCredential]::new('', $secret).Password)
  $process.StandardInput.Close()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { throw '계정 등록 상태를 다시 확인하세요.' }
} finally {
  $secret.Dispose()
  $process.Dispose()
}
