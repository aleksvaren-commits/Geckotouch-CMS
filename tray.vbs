' Запускает оконную оболочку Geckotouch CMS. Аргумент open открывает окно.
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
args = ""
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "open" Then args = " --open"
End If
sh.Run """" & dir & "\GeckotouchDesktop.exe""" & args, 0, False
