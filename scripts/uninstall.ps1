param(
    [ValidateSet('Global', 'Project')]
    [string]$Scope = 'Global',
    [string]$ProjectDir = '',
    [string]$TargetDir = '',
    [switch]$DryRun,
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'

if ($TargetDir) {
    $resolvedTarget = [System.IO.Path]::GetFullPath($TargetDir)
    $scopeLabel = '自定义目标'
} elseif ($Scope -eq 'Project') {
    if (-not $ProjectDir) {
        $ProjectDir = (Get-Location).Path
    }
    $resolvedProject = [System.IO.Path]::GetFullPath($ProjectDir)
    $resolvedTarget = Join-Path $resolvedProject '.agents\plugins\lean-dev'
    $scopeLabel = '项目级'
} else {
    $resolvedTarget = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev'
    $scopeLabel = '全局'
}

if (-not (Test-Path -LiteralPath $resolvedTarget -PathType Container)) {
    Write-Error "目标目录不存在：$resolvedTarget"
    exit 1
}

$manifestPath = Join-Path $resolvedTarget 'plugin.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    Write-Error "已拒绝卸载：目标目录不含 plugin.json，不是合法的 lean-dev 插件目录：$resolvedTarget"
    exit 1
}

try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
    Write-Error "已拒绝卸载：无法解析 $manifestPath（$($_.Exception.Message)）"
    exit 1
}

if ($manifest.name -ne 'lean-dev') {
    Write-Error "已拒绝卸载：plugin.json 中 name 为 '$($manifest.name)'，而非 'lean-dev'：$resolvedTarget"
    exit 1
}

if (Test-Path -LiteralPath (Join-Path $resolvedTarget '.git')) {
    Write-Error "已拒绝卸载：目标目录包含 .git 版本库，疑似源码仓而非安装副本：$resolvedTarget"
    exit 1
}

$parentDir = Split-Path -Parent $resolvedTarget
$grandParentDir = Split-Path -Parent $parentDir
$backupRoot = if ($grandParentDir) { Join-Path $grandParentDir 'lean-dev-backups' } else { Join-Path $parentDir 'lean-dev-backups' }
$timestamp = Get-Date -Format 'yyyyMMdd_HHmmss_fff'
$backupPath = Join-Path $backupRoot ("$(Split-Path -Leaf $resolvedTarget)-uninstalled-$timestamp")

if ($DryRun) {
    Write-Output "[DryRun] 卸载范围：$scopeLabel"
    Write-Output "[DryRun] 目标目录：$resolvedTarget（已校验 name=lean-dev）"
    if ($Remove) {
        Write-Output '[DryRun] 模式：永久移除已校验插件目录（因显式指定 -Remove）'
    } else {
        Write-Output "[DryRun] 模式：安全移至时间戳备份目录 $backupPath"
    }
    exit 0
}

if ($Remove) {
    foreach ($reqRel in @('rules\AGENTS.md', 'skills\lean-dev\SKILL.md')) {
        $reqPath = Join-Path $resolvedTarget $reqRel
        if (-not (Test-Path -LiteralPath $reqPath -PathType Leaf)) {
            Write-Error "已拒绝永久删除：目标目录缺少插件核心文件 $reqRel，请确认目标为完整安装副本：$resolvedTarget"
            exit 1
        }
    }
    Remove-Item -LiteralPath $resolvedTarget -Recurse -Force
    Write-Output "已移除 $scopeLabel 插件目录（因显式指定 -Remove）：$resolvedTarget"
} else {
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    Move-Item -LiteralPath $resolvedTarget -Destination $backupPath -Force
    Write-Output "已安全卸载 $scopeLabel 插件并移至备份目录：$backupPath"
}
