<#
.SYNOPSIS
  Remove as tarefas agendadas do robô SAP (não apaga arquivos nem configuração).
#>
$ErrorActionPreference = "Continue"
foreach ($nome in "CockpitRoboSAP-Ciclo", "CockpitRoboSAP-Agendado") {
    if (Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $nome -Confirm:$false
        Write-Host "Removida: $nome"
    } else {
        Write-Host "Não encontrada: $nome"
    }
}
