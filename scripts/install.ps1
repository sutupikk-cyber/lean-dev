param(
    [ValidateSet('Global', 'Project')]
    [string]$Scope = 'Global',
    [string]$ProjectDir = '',
    [string]$TargetDir = '',
    [switch]$Force,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'plugin.json'))) {
    Write-Error "未在 $repoRoot 找到 plugin.json，请在 lean-dev 仓库内运行此脚本。"
    exit 1
}

if ($TargetDir) {
    $resolvedTarget = [System.IO.Path]::GetFullPath($TargetDir)
    $scopeLabel = '自定义目标'
} elseif ($Scope -eq 'Project') {
    if (-not $ProjectDir) {
        $ProjectDir = (Get-Location).Path
    }
    $resolvedProject = [System.IO.Path]::GetFullPath($ProjectDir)
    if (-not (Test-Path -LiteralPath $resolvedProject -PathType Container)) {
        Write-Error "项目目录不存在：$resolvedProject"
        exit 1
    }
    $resolvedTarget = Join-Path $resolvedProject '.agents\plugins\lean-dev'
    $scopeLabel = '项目级'
} else {
    $resolvedTarget = Join-Path $env:USERPROFILE '.gemini\config\plugins\lean-dev'
    $scopeLabel = '全局'
}

$runtimeItems = @('plugin.json', 'rules', 'skills', 'README.md', 'LICENSE')
foreach ($item in $runtimeItems) {
    $srcPath = Join-Path $repoRoot $item
    if (-not (Test-Path -LiteralPath $srcPath)) {
        Write-Error "缺少待安装文件或目录：$srcPath"
        exit 1
    }
}

$targetExists = Test-Path -LiteralPath $resolvedTarget
$parentDir = Split-Path -Parent $resolvedTarget
$grandParentDir = Split-Path -Parent $parentDir
$backupRoot = if ($grandParentDir) { Join-Path $grandParentDir 'lean-dev-backups' } else { Join-Path $parentDir 'lean-dev-backups' }
$timestamp = Get-Date -Format 'yyyyMMdd_HHmmss_fff'
$backupPath = Join-Path $backupRoot ("$(Split-Path -Leaf $resolvedTarget)-$timestamp")

if ($DryRun) {
    Write-Output "[DryRun] 安装范围：$scopeLabel"
    Write-Output "[DryRun] 源仓库：$repoRoot"
    Write-Output "[DryRun] 目标目录：$resolvedTarget"
    Write-Output "[DryRun] 将复制内容：$($runtimeItems -join ', ')"
    if ($targetExists) {
        if ($Force) {
            Write-Output "[DryRun] 目标已存在，将先备份至：$backupPath"
        } else {
            Write-Output '[DryRun] 目标已存在；正式执行请附加 -Force 以先备份再覆盖。'
        }
    }
    exit 0
}

if ($targetExists -and -not $Force) {
    Write-Error "目标目录已存在：$resolvedTarget。为防止覆盖既有插件，已拒绝静默覆盖；如需先备份再覆盖，请显式附加 -Force。"
    exit 1
}

if ($targetExists -and $Force) {
    if (Test-Path -LiteralPath (Join-Path $resolvedTarget '.git')) {
        Write-Error "已拒绝覆盖：目标目录包含 .git 版本库，疑似源码仓而非安装副本：$resolvedTarget"
        exit 1
    }
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    Move-Item -LiteralPath $resolvedTarget -Destination $backupPath -Force
    Write-Output "已将旧版目录备份至：$backupPath"
}

New-Item -ItemType Directory -Path $resolvedTarget -Force | Out-Null
foreach ($item in $runtimeItems) {
    $srcPath = Join-Path $repoRoot $item
    $dstPath = Join-Path $resolvedTarget $item
    if (Test-Path -LiteralPath $srcPath -PathType Container) {
        Copy-Item -LiteralPath $srcPath -Destination $dstPath -Recurse -Force
    } else {
        Copy-Item -LiteralPath $srcPath -Destination $dstPath -Force
    }
}

Write-Output "已完成 $scopeLabel 安装：$resolvedTarget"
Write-Output '下一步验证命令：'
Write-Output "  agy plugin validate '$resolvedTarget' --strict --json"
if ($Scope -eq 'Project' -and -not $TargetDir) {
    Write-Output "  node '$resolvedTarget\skills\lean-dev\scripts\codex-review.mjs' check"
    Write-Output "  node '$(Join-Path $repoRoot 'scripts\doctor.mjs')' --project-dir '$resolvedProject'"
} else {
    Write-Output "  node '$resolvedTarget\skills\lean-dev\scripts\codex-review.mjs' check"
    Write-Output "  node '$(Join-Path $repoRoot 'scripts\doctor.mjs')' --plugin-dir '$resolvedTarget'"
}
