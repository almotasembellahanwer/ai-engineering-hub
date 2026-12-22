param(
  [Parameter(Mandatory)][string]$Organization,
  [Parameter(Mandatory)][string]$Project,
  [Parameter(Mandatory)][int]$Id,
  [Parameter(Mandatory)][string]$HtmlFile,
  [string[]]$Images = @(),
  [string]$AssignTo,
  [Parameter(Mandatory)][string]$EnvFile,
  [Parameter(Mandatory)][string]$TokenKey,
  [switch]$DryRun
)
$ErrorActionPreference = "Stop"

$line = Get-Content $EnvFile | Where-Object { $_ -match "^\s*$([regex]::Escape($TokenKey))=" } | Select-Object -First 1
if (-not $line) { throw "$TokenKey is missing from $EnvFile" }
$token = $line.Substring($line.IndexOf('=') + 1)
$auth = @{ Authorization = "Basic " + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes(":$token")) }

$html = [IO.File]::ReadAllText($HtmlFile)
$base = "https://dev.azure.com/$Organization"
$workItemLink = "$base/$Project/_workitems/edit/$Id"

$names = @($Images | ForEach-Object { Split-Path $_ -Leaf })
if (($names | Select-Object -Unique).Count -ne $names.Count) { throw "Two images share a file name" }
foreach ($image in $Images) {
  if (-not (Test-Path $image)) { throw "Image not found: $image" }
  $placeholder = "{{img:$(Split-Path $image -Leaf)}}"
  if ([regex]::Matches($html, [regex]::Escape($placeholder)).Count -ne 1) { throw "The comment must hold $placeholder exactly once" }
}
$unfilled = [regex]::Matches(($html -replace '\{\{img:[^}]+\}\}', ''), '\{[^}]*\}') | ForEach-Object { $_.Value }
if ($unfilled) { throw "The comment has unfilled fields: $($unfilled -join ', ')" }
$leftover = [regex]::Matches($html, '\{\{img:([^}]+)\}\}') | Where-Object { $names -notcontains $_.Groups[1].Value }
if ($leftover) { throw "The comment has an image placeholder with no image: $($leftover[0].Value)" }

if ($DryRun) {
  foreach ($image in $Images) { "would upload $(Split-Path $image -Leaf) ($((Get-Item $image).Length) bytes)" }
  "would post a comment of $($html.Length) characters to work item $Id"
  if ($AssignTo) { "would assign work item $Id to $AssignTo" }
  "dry run: nothing was sent"
  return
}

foreach ($image in $Images) {
  $name = Split-Path $image -Leaf
  $uploaded = Invoke-RestMethod -Method Post -Headers $auth -Uri "$base/_apis/wit/attachments?fileName=$([uri]::EscapeDataString($name))&api-version=7.1" -ContentType "application/octet-stream" -InFile $image
  $alt = [Net.WebUtility]::HtmlEncode($name)
  $html = $html.Replace("{{img:$name}}", "<img src=`"$($uploaded.url)`" alt=`"$alt`" />")
}

$comment = Invoke-RestMethod -Method Post -Headers $auth -Uri "$base/$Project/_apis/wit/workItems/$Id/comments?api-version=7.1-preview.4" -ContentType "application/json" -Body (@{ text = $html } | ConvertTo-Json)
"commentId=$($comment.id)"

if ($AssignTo) {
  $patch = ConvertTo-Json -InputObject @(@{ op = "add"; path = "/fields/System.AssignedTo"; value = $AssignTo })
  try {
    Invoke-RestMethod -Method Patch -Headers $auth -Uri "$base/$Project/_apis/wit/workitems/${Id}?api-version=7.1" -ContentType "application/json-patch+json" -Body $patch | Out-Null
  }
  catch {
    throw "The comment was posted (commentId=$($comment.id)) but the assignment failed: $($_.Exception.Message). Do not post the comment again."
  }
}
"workItem=$workItemLink"
