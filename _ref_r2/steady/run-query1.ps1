$ErrorActionPreference = 'Continue'
Set-Location 'C:\Users\Administrator\Documents\Steady'
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:3425'
$env:ANTHROPIC_AUTH_TOKEN = 'magpie'
$prompt = @'
No skills. Make exactly one tool call: mcp__lens-studio__scene-graphql with this GraphQL query:

{ rootSceneObjects { id name localTransform { position { x y z } scale { x y z } rotation { x y z } } children { id name } } }

Then return the raw JSON result verbatim inside a fenced block. Do nothing else.
'@
& claude -p --permission-mode bypassPermissions --model 'auto/gemini-4-neon' $prompt *> 'query1.log'
"EXIT=$LASTEXITCODE" | Out-File -FilePath 'query1.done' -Encoding ascii
