# Publish dsh-repair-kit to GitHub (run after installing Git + GitHub CLI and logging in)
# Usage:
#   pwsh -ExecutionPolicy Bypass -File .\publish.ps1 -RepoName dsh-repair-kit -Visibility public

param(
  [string]$RepoName = "dsh-repair-kit",
  [ValidateSet("public","private")]
  [string]$Visibility = "public"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "git not found. Install Git first." }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "gh not found. Install GitHub CLI first." }

gh auth status

if (-not (Test-Path ".git")) {
  git init
  git branch -M main
}

git add -A
if (-not (git status --porcelain)) {
  Write-Host "No changes to commit."
} else {
  git commit -m "feat: initial dsh-repair-kit plugin"
}

# Create repo if it doesn't exist, then push
$owner = (gh api user --jq .login)
$full = "$owner/$RepoName"
$exists = $true
try { gh repo view $full | Out-Null } catch { $exists = $false }

if (-not $exists) {
  if ($Visibility -eq "public") {
    gh repo create $RepoName --public --source=. --remote=origin --push
  } else {
    gh repo create $RepoName --private --source=. --remote=origin --push
  }
} else {
  if (-not (git remote get-url origin 2>$null)) {
    git remote add origin "https://github.com/$full.git"
  }
  git push -u origin main
}

Write-Host "Published: https://github.com/$full"
