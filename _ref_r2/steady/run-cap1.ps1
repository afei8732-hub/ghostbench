$ErrorActionPreference = 'Continue'
Set-Location 'C:\Users\Administrator\Documents\Steady'
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:3425'
$env:ANTHROPIC_AUTH_TOKEN = 'magpie'
$prompt = @'
No skills. One task only: call the lens-studio MCP tool CaptureRuntimeViewTool for the visible preview (list previews first if needed), and save the returned image to C:\Users\Administrator\Documents\Steady\runtime1.png (write the bytes). Then reply with one line: the preview name, image size, and whether the capture succeeded. Do nothing else.
'@
& claude -p --permission-mode bypassPermissions --model 'auto/gemini-4-neon' $prompt *> 'cap1.log'
"EXIT=$LASTEXITCODE" | Out-File -FilePath 'cap1.done' -Encoding ascii

