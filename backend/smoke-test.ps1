param(
  [switch]$StartServer = $true
)

$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3001/api/v1'
$wd = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendRoot = Resolve-Path (Join-Path $wd '.')

$proc = $null
$logOut = Join-Path $backendRoot 'smoke_stdout.log'
$logErr = Join-Path $backendRoot 'smoke_stderr.log'

function Wait-Task {
  param(
    [string]$ProjectId,
    [string]$TaskId,
    [int]$MaxSeconds = 900
  )

  for ($i = 0; $i -lt $MaxSeconds; $i++) {
    Start-Sleep -Seconds 1
    $taskResp = Invoke-RestMethod -Uri "$base/projects/$ProjectId/tasks/$TaskId" -Method Get
    $status = $taskResp.data.task.status
    if ($status -eq 'succeeded' -or $status -eq 'failed') {
      return $taskResp.data.task
    }
  }

  throw "任务超时: $TaskId"
}

try {
  if ($StartServer) {
    if (Test-Path $logOut) { Remove-Item $logOut -Force }
    if (Test-Path $logErr) { Remove-Item $logErr -Force }

    $proc = Start-Process -FilePath node -ArgumentList 'src/server.js' -WorkingDirectory $backendRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $logOut -RedirectStandardError $logErr
    Start-Sleep -Seconds 1
  }

  $homeResp = Invoke-WebRequest -Uri 'http://localhost:3001' -UseBasicParsing
  $health = Invoke-RestMethod -Uri 'http://localhost:3001/health' -Method Get

  $projectResp = Invoke-RestMethod -Uri "$base/projects" -Method Post -ContentType 'application/json' -Body (@{
      project_name = "SMOKE_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
      company_name = '示例公司'
    } | ConvertTo-Json -Compress)

  $projectId = $projectResp.data.project_id

  $sampleFile = Resolve-Path (Join-Path $backendRoot '..\尽调AGENT-第一版MD\项目说明.md')
  $uploadRaw = & curl.exe -s -X POST -F "file=@$sampleFile" -F "source_type=upload_material" -F "material_type=other" "$base/projects/$projectId/files"
  $uploadResp = $uploadRaw | ConvertFrom-Json

  $startResp = Invoke-RestMethod -Uri "$base/projects/$projectId/analysis/start" -Method Post -ContentType 'application/json' -Body (@{
      template_version = 'v1'
      ruleset_version = 'v1'
      report_depth = 'standard'
    } | ConvertTo-Json -Compress)

  $task = Wait-Task -ProjectId $projectId -TaskId $startResp.data.task_id

  if ($task.status -ne 'succeeded') {
    throw "分析任务失败: $($task.error_message)"
  }

  $versionsResp = Invoke-RestMethod -Uri "$base/projects/$projectId/versions" -Method Get
  $versionId = $versionsResp.data.items[0].version_id

  $completeResp = Invoke-RestMethod -Uri "$base/projects/$projectId/complete" -Method Post -ContentType 'application/json' -Body (@{
      version_id = $versionId
    } | ConvertTo-Json -Compress)

  $download = Invoke-WebRequest -Uri "http://localhost:3001$($completeResp.data.download_url)" -UseBasicParsing

  [PSCustomObject]@{
    success = $true
    home_status = $homeResp.StatusCode
    health_ok = $health.ok
    project_id = $projectId
    upload_code = $uploadResp.code
    version_count = ($versionsResp.data.items | Measure-Object).Count
    artifact_id = $completeResp.data.artifact_id
    download_status = $download.StatusCode
  } | Format-List
}
catch {
  Write-Host "[SMOKE FAILED] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -Force
  }
}

