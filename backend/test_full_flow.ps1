# ============================================================================
# Test complet du flux RAG + Agent IA (version simplifiée avec curl)
# ============================================================================
$ErrorActionPreference = "Stop"
$BASE = "http://localhost:8000"
$ADMIN_EMAIL = "admin@gmail.com"
$ADMIN_PASS = "qwertyuiop09"
$CUST_EMAIL = "a@gmail.com"
$CUST_PASS = "qwertyuiop09"

Write-Host "=== 1. Health check ===" -ForegroundColor Cyan
$health = Invoke-RestMethod -Uri "$BASE/health" -Method Get -TimeoutSec 10
Write-Host "Backend OK : $($health | ConvertTo-Json -Depth 3)" -ForegroundColor Green

Write-Host "`n=== 2. Login admin ===" -ForegroundColor Cyan
$adminBody = @{ email = $ADMIN_EMAIL; password = $ADMIN_PASS } | ConvertTo-Json
$adminResp = Invoke-RestMethod -Uri "$BASE/api/v1/auth/login" -Method Post -ContentType "application/json" -Body $adminBody -TimeoutSec 30
$adminToken = $adminResp.access_token
Write-Host "Token admin OK" -ForegroundColor Green

Write-Host "`n=== 3. Créer KB ===" -ForegroundColor Cyan
$kbBody = @{ name = "FAQ Test"; language = "fr" } | ConvertTo-Json
$kb = Invoke-RestMethod -Uri "$BASE/api/v1/knowledge-bases" -Method Post -Headers @{ Authorization = "Bearer $adminToken" } -ContentType "application/json" -Body $kbBody -TimeoutSec 30
$kbId = $kb.id
Write-Host "KB id=$kbId" -ForegroundColor Green

Write-Host "`n=== 4. Créer document test ===" -ForegroundColor Cyan
$docContent = @"
Politique de livraison
Le délai de livraison standard est de cinq jours ouvrés en France métropolitaine.
Les commandes passes avant 14 heures sont expediees le jour même.
La livraison express est disponible en 48 heures.
Au Maroc, comptez huit jours ouvrés.
Vous recevez un numéro de suivi par email dès l'expedition du colis.
"@
$docPath = Join-Path $PSScriptRoot "livraison_test.txt"
$docContent | Out-File -FilePath $docPath -Encoding UTF8
Write-Host "Document : $docPath" -ForegroundColor Green

Write-Host "`n=== 5. Upload document (curl) ===" -ForegroundColor Cyan
$uploadResp = & curl -s -X POST "$BASE/api/v1/documents/upload" `
  -H "Authorization: Bearer $adminToken" `
  -F "knowledge_base_id=$kbId" `
  -F "category=Livraison" `
  -F "file=@$docPath"
$doc = $uploadResp | ConvertFrom-Json
$docId = $doc.id
Write-Host "Document id=$docId statut=$($doc.status)" -ForegroundColor Green

Write-Host "`n=== 6. Attente indexation ===" -ForegroundColor Cyan
$indexed = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $ds = Invoke-RestMethod -Uri "$BASE/api/v1/documents/$docId" -Method Get -Headers @{ Authorization = "Bearer $adminToken" } -TimeoutSec 30
    Write-Host "  essai $($i+1): statut=$($ds.status) chunks=$($ds.chunk_count)"
    if ($ds.status -eq "indexed") { $indexed = $true; break }
    if ($ds.status -eq "failed") { Write-Error "Echec indexation: $($ds.error_reason)"; break }
}
if (-not $indexed) { Write-Warning "Pas encore indexe apres 30s" }

Write-Host "`n=== 7. Login client ===" -ForegroundColor Cyan
$custBody = @{ email = $CUST_EMAIL; password = $CUST_PASS } | ConvertTo-Json
$custResp = Invoke-RestMethod -Uri "$BASE/api/v1/auth/login" -Method Post -ContentType "application/json" -Body $custBody -TimeoutSec 30
$custToken = $custResp.access_token
Write-Host "Token client OK" -ForegroundColor Green

Write-Host "`n=== 8. Créer conversation ===" -ForegroundColor Cyan
$convBody = @{ title = "Test livraison" } | ConvertTo-Json
$conv = Invoke-RestMethod -Uri "$BASE/api/v1/conversations" -Method Post -Headers @{ Authorization = "Bearer $custToken" } -ContentType "application/json" -Body $convBody -TimeoutSec 30
$convId = $conv.id
Write-Host "Conversation id=$convId" -ForegroundColor Green

Write-Host "`n=== 9. Envoyer message ===" -ForegroundColor Cyan
$question = "Quel est le delai de livraison ?"
Write-Host "Question : $question" -ForegroundColor Yellow
$msgBody = @{ content = $question } | ConvertTo-Json
$msgResp = Invoke-RestMethod -Uri "$BASE/api/v1/conversations/$convId/messages" -Method Post -Headers @{ Authorization = "Bearer $custToken" } -ContentType "application/json" -Body $msgBody -TimeoutSec 30
Write-Host "`n=== REPONSE ===" -ForegroundColor Green
Write-Host "Statut : $($msgResp.conversation_status)"
Write-Host "Utilisateur : $($msgResp.user_message.content)"
if ($msgResp.ai_message) {
    Write-Host "IA : $($msgResp.ai_message.content)" -ForegroundColor Cyan
    Write-Host "Confiance : $($msgResp.ai_message.confidence)"
    if ($msgResp.ai_message.sources) { foreach ($s in $msgResp.ai_message.sources) { Write-Host "  Source: $($s.title) score=$($s.score)" } }
} else {
    Write-Host "Aucune reponse IA" -ForegroundColor Yellow
}

Write-Host "`n=== TEST TERMINE ===" -ForegroundColor Green
