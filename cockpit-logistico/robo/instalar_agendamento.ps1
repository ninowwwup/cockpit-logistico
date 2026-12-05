<#
.SYNOPSIS
  Registra as tarefas agendadas do robô SAP para o usuário atual (sem administrador).
  - CockpitRoboSAP-Ciclo : ao fazer logon, roda "--ciclo" (consulta pedidos do cockpit).
  - CockpitRoboSAP-Agendado : dias úteis no horário informado, roda "--agendado".
.PARAMETER Horario
  Horário da extração agendada (HH:mm). Padrão 07:30.
.PARAMETER Python
  Executável do Python. Padrão: o "py" launcher (py -3).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\instalar_agendamento.ps1 -Horario 07:00
#>
param(
    [string]$Horario = "07:30",
    [string]$Python = ""
)
$ErrorActionPreference = "Stop"
$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $pasta "robo_sap.py"
if (-not (Test-Path (Join-Path $pasta "config.local.json"))) {
    Write-Warning "config.local.json não encontrado em $pasta. Crie-o a partir de config.exemplo.json antes de usar o robô."
}
if ($Python -ne "") { $exe = $Python; $prefixo = "" }
else { $exe = "py.exe"; $prefixo = "-3 " }

$usuario = "$env:USERDOMAIN\$env:USERNAME"
# Reinício automático se o processo cair (erro inesperado, SAP travado): até 5 vezes, uma por minuto.
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 0) -MultipleInstances IgnoreNew `
    -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
# Interativo (precisa da sessão do usuário, onde o SAP GUI está aberto); não exige senha nem admin.
$principal = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited

$acaoCiclo = New-ScheduledTaskAction -Execute $exe -Argument "$prefixo`"$script`" --ciclo" -WorkingDirectory $pasta
$gatilhoLogon = New-ScheduledTaskTrigger -AtLogOn -User $usuario
Register-ScheduledTask -TaskName "CockpitRoboSAP-Ciclo" -Action $acaoCiclo -Trigger $gatilhoLogon `
    -Settings $config -Principal $principal -Force | Out-Null

$acaoAg = New-ScheduledTaskAction -Execute $exe -Argument "$prefixo`"$script`" --agendado" -WorkingDirectory $pasta
$gatilhoSemana = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At $Horario
$configAg = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName "CockpitRoboSAP-Agendado" -Action $acaoAg -Trigger $gatilhoSemana `
    -Settings $configAg -Principal $principal -Force | Out-Null

Write-Host "Tarefas registradas: CockpitRoboSAP-Ciclo (logon) e CockpitRoboSAP-Agendado (seg-sex $Horario)."
Write-Host "O ciclo inicia no próximo logon; para iniciar agora: Start-ScheduledTask -TaskName CockpitRoboSAP-Ciclo"
