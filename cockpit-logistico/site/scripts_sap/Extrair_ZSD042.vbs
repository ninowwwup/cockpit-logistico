' Cockpit Logistico - Extracao da ZSD042 (listas de remessa)
' Uso: com o SAP aberto e logado, de dois cliques neste arquivo.
' Pede o periodo (data de criacao), roda a ZSD042 com a sua variante e salva
' em Documentos\Cockpit_SAP\SAP_ZSD042_<hora>.xlsx para importar no Cockpit.
Option Explicit
Const TRANSACAO = "ZSD042"
Dim session, de, ate, arquivo
Set session = SessaoSap()
de = PedirData("Data de criacao - DE:", Fmt(Date - 7))
ate = PedirData("Data de criacao - ATE:", Fmt(Date))
arquivo = PastaSaida() & "\SAP_ZSD042_" & EpochMs() & ".xlsx"

session.findById("wnd[0]").maximize
session.findById("wnd[0]/tbar[0]/okcd").text = "/nzsd042"
session.findById("wnd[0]").sendVKey 0
' Variante salva pelo usuario logado (mesmo passo da gravacao)
session.findById("wnd[0]/tbar[1]/btn[17]").press
session.findById("wnd[1]/usr/txtV-LOW").text = session.Info.User
session.findById("wnd[1]/usr/txtENAME-LOW").text = ""
session.findById("wnd[1]/tbar[0]/btn[8]").press
session.findById("wnd[0]/usr/ctxtS_ERDAT-LOW").text = de
session.findById("wnd[0]/usr/ctxtS_ERDAT-HIGH").text = ate
session.findById("wnd[0]/tbar[1]/btn[8]").press
ExportarParaExcel session, arquivo
' ---------------------------------------------------------------------------
' Funcoes comuns (Cockpit Logistico) - nao altere abaixo desta linha
' ---------------------------------------------------------------------------
Function PedirData(titulo, sugestao)
    Dim r
    Do
        r = InputBox(titulo & vbCrLf & vbCrLf & "Formato: dd.mm.aaaa", "Cockpit Logistico - " & TRANSACAO, sugestao)
        If r = "" Then
            MsgBox "Extracao cancelada.", vbInformation, "Cockpit Logistico"
            WScript.Quit
        End If
        r = Replace(Replace(Trim(r), "/", "."), "-", ".")
        If DataValida(r) Then Exit Do
        MsgBox "Data invalida: " & r & vbCrLf & "Use dd.mm.aaaa (ex.: 05.12.2026).", vbExclamation, "Cockpit Logistico"
    Loop
    PedirData = r
End Function

Function DataValida(s)
    DataValida = False
    If Len(s) <> 10 Or Mid(s, 3, 1) <> "." Or Mid(s, 6, 1) <> "." Then Exit Function
    If Not IsNumeric(Left(s, 2)) Or Not IsNumeric(Mid(s, 4, 2)) Or Not IsNumeric(Right(s, 4)) Then Exit Function
    On Error Resume Next
    Dim d: d = DateSerial(CInt(Right(s, 4)), CInt(Mid(s, 4, 2)), CInt(Left(s, 2)))
    DataValida = (Err.Number = 0 And Day(d) = CInt(Left(s, 2)) And Month(d) = CInt(Mid(s, 4, 2)))
    On Error GoTo 0
End Function

Function Fmt(d)
    Fmt = Right("0" & Day(d), 2) & "." & Right("0" & Month(d), 2) & "." & Year(d)
End Function

Function EpochMs()
    ' Horario UTC em milissegundos: o cockpit le a hora da extracao pelo nome do arquivo.
    Dim w: Set w = CreateObject("WbemScripting.SWbemDateTime")
    w.SetVarDate Now, True
    EpochMs = CStr(DateDiff("s", #1/1/1970#, w.GetVarDate(False))) & "000"
End Function

Function PastaSaida()
    Dim fso, sh, p
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set sh = CreateObject("WScript.Shell")
    p = sh.SpecialFolders("MyDocuments") & "\Cockpit_SAP"
    If Not fso.FolderExists(p) Then fso.CreateFolder p
    PastaSaida = p
End Function

Function SessaoSap()
    Dim gui, app, con
    On Error Resume Next
    Set gui = GetObject("SAPGUI")
    If Err.Number <> 0 Then
        MsgBox "Abra o SAP e faca login antes de rodar este script.", vbExclamation, "Cockpit Logistico"
        WScript.Quit
    End If
    Set app = gui.GetScriptingEngine
    Set con = app.Children(0)
    Set SessaoSap = con.Children(0)
    If Err.Number <> 0 Then
        MsgBox "Nenhuma sessao SAP aberta. Faca login e tente de novo.", vbExclamation, "Cockpit Logistico"
        WScript.Quit
    End If
    On Error GoTo 0
End Function

Sub ExportarParaExcel(session, arquivo)
    ' Mesmo caminho da gravacao (&XXL): o SAP abre a planilha no Excel; o script salva e fecha.
    Dim grid, xl, wb, i
    On Error Resume Next
    Set grid = session.findById("wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell")
    If Err.Number <> 0 Then
        MsgBox "O SAP nao trouxe dados para estas datas." & vbCrLf & "Mensagem do SAP: " & session.findById("wnd[0]/sbar").Text, vbInformation, "Cockpit Logistico"
        WScript.Quit
    End If
    On Error GoTo 0
    grid.contextMenu
    grid.selectContextMenuItem "&XXL"
    session.findById("wnd[1]/tbar[0]/btn[20]").press
    session.findById("wnd[1]/tbar[0]/btn[0]").press
    ' Espera o Excel abrir a planilha (ate 60 s).
    For i = 1 To 60
        WScript.Sleep 1000
        On Error Resume Next
        Set xl = GetObject(, "Excel.Application")
        If Err.Number = 0 Then
            If xl.Workbooks.Count > 0 Then Set wb = xl.ActiveWorkbook
        End If
        Err.Clear
        On Error GoTo 0
        If IsObject(wb) Then Exit For
    Next
    If Not IsObject(wb) Then
        MsgBox "O Excel nao abriu a planilha. Salve manualmente em " & arquivo, vbExclamation, "Cockpit Logistico"
        WScript.Quit
    End If
    xl.DisplayAlerts = False
    wb.SaveAs arquivo, 51
    wb.Close False
    If xl.Workbooks.Count = 0 Then xl.Quit
    MsgBox "Pronto! Arquivo salvo em:" & vbCrLf & arquivo & vbCrLf & vbCrLf & _
        "Agora no Cockpit: Importar base > escolha este arquivo > Publicar para o time.", vbInformation, "Cockpit Logistico"
    CreateObject("WScript.Shell").Run "explorer.exe /select,""" & arquivo & """"
End Sub
