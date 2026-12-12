param(
  [int]$Port = 8787,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BaseUrl = "http://127.0.0.1:$Port/"
$script:LocalTeacherToken = $null

$MimeTypes = @{
  '.html' = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.sql'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/markdown; charset=utf-8'
}

$StatusText = @{
  200 = 'OK'
  400 = 'Bad Request'
  403 = 'Forbidden'
  404 = 'Not Found'
  405 = 'Method Not Allowed'
  500 = 'Internal Server Error'
}

function Write-HttpResponse {
  param(
    [System.Net.Sockets.NetworkStream]$Stream,
    [int]$StatusCode,
    [string]$ContentType,
    [byte[]]$BodyBytes,
    [hashtable]$ExtraHeaders = @{}
  )
  $reason = if ($StatusText.ContainsKey($StatusCode)) { $StatusText[$StatusCode] } else { 'OK' }
  $header = "HTTP/1.1 $StatusCode $reason`r`nContent-Type: $ContentType`r`nContent-Length: $($BodyBytes.Length)`r`nConnection: close`r`nCache-Control: no-cache`r`n"
  foreach ($k in $ExtraHeaders.Keys) {
    $header += "${k}: $($ExtraHeaders[$k])`r`n"
  }
  $header += "`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $Stream.Flush()
}

function Write-JsonResponse {
  param($Stream, [int]$StatusCode, $Obj, [hashtable]$ExtraHeaders = @{})
  $json = ($Obj | ConvertTo-Json -Depth 10 -Compress)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Write-HttpResponse -Stream $Stream -StatusCode $StatusCode -ContentType 'application/json; charset=utf-8' -BodyBytes $bytes -ExtraHeaders $ExtraHeaders
}

function Read-HttpRequest {
  param([System.Net.Sockets.NetworkStream]$Stream)
  $mem = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $headerEnd = -1

  while ($headerEnd -lt 0) {
    $read = $Stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { return $null }
    $mem.Write($buf, 0, $read)
    $all = $mem.ToArray()
    $rawAscii = [System.Text.Encoding]::ASCII.GetString($all)
    $headerEnd = $rawAscii.IndexOf("`r`n`r`n")
    if ($mem.Length -gt 1048576) { return $null }
  }

  $allBytes = $mem.ToArray()
  $headerText = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)
  $lines = $headerText -split "`r`n"
  $parts = $lines[0] -split ' '
  $method = $parts[0].ToUpperInvariant()
  $rawUrl = if ($parts.Length -ge 2) { $parts[1] } else { '/' }
  $path = ($rawUrl -split '\?')[0]

  $headers = @{}
  for ($i = 1; $i -lt $lines.Length; $i++) {
    $colon = $lines[$i].IndexOf(':')
    if ($colon -gt 0) {
      $k = $lines[$i].Substring(0, $colon).Trim().ToLowerInvariant()
      $v = $lines[$i].Substring($colon + 1).Trim()
      $headers[$k] = $v
    }
  }

  $contentLength = 0
  if ($headers.ContainsKey('content-length')) {
    [void][int]::TryParse($headers['content-length'], [ref]$contentLength)
  }

  $bodyStart = $headerEnd + 4
  $already = $allBytes.Length - $bodyStart
  while ($already -lt $contentLength) {
    $read = $Stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { break }
    $mem.Write($buf, 0, $read)
    $already += $read
  }

  $finalBytes = $mem.ToArray()
  $bodyText = ''
  if ($contentLength -gt 0 -and $finalBytes.Length -ge ($bodyStart + $contentLength)) {
    $bodyText = [System.Text.Encoding]::UTF8.GetString($finalBytes, $bodyStart, $contentLength)
  }

  return [pscustomobject]@{
    Method  = $method
    Path    = $path
    Headers = $headers
    Body    = $bodyText
  }
}

function Invoke-LocalGeminiQuiz {
  param($Req, $Stream)
  try {
    $body = if ($Req.Body) { $Req.Body | ConvertFrom-Json } else { [pscustomobject]@{} }
    $apiKey = if ($Req.Headers.ContainsKey('x-gemini-key')) { $Req.Headers['x-gemini-key'] } else { '' }
    if (-not $apiKey) { $apiKey = $env:GEMINI_API_KEY }
    $apiKey = [string]$apiKey
    $apiKey = $apiKey.Trim()

    if (-not $apiKey) {
      Write-JsonResponse -Stream $Stream -StatusCode 400 -Obj @{
        code  = 'MISSING_API_KEY'
        error = 'مفتاح Gemini API غير مضبوط محلياً. أضفه في تبويب الإعدادات أو في متغير البيئة GEMINI_API_KEY.'
      }
      return
    }

    $curriculumMap = @{
      'EG'      = 'المنهج المصري'
      'SA'      = 'المنهج السعودي'
      'QA'      = 'المنهج القطري'
      'GENERAL' = 'منهج عربي عام'
    }
    $curKey = [string]$body.curriculum
    $curriculum = if ($curriculumMap.ContainsKey($curKey)) { $curriculumMap[$curKey] } else { 'منهج عربي عام' }
    $allowedModels = @('gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro')
    $model = if ($allowedModels -contains $body.model) { $body.model } else { 'gemini-3.8-flash' }
    $rawCount = 5
    [void][int]::TryParse([string]$body.count, [ref]$rawCount)
    $count = [Math]::Min([Math]::Max($rawCount, 1), 10)
    $weak = if ($body.weakTopics -and $body.weakTopics.Count -gt 0) { "ركّز على تقوية الطالب في: $($body.weakTopics -join '، ')." } else { '' }

    $prompt = @"
أنت معلم خبير في $($body.subject) وفق $curriculum للصف "$($body.grade)".
أنشئ كويزاً من $count أسئلة اختيار من متعدد باللغة العربية الفصحى الواضحة (وإذا كانت المادة لغة إنجليزية فاكتب نص الأسئلة والخيارات بالإنجليزية مع الشرح بالعربية).
الموضوع: $($body.topic)
مستوى الصعوبة: $($body.difficulty).
$weak
أعد الإجابة بصيغة JSON فقط بالبنية التالية:
{"title": "عنوان الكويز", "questions": [{"question": "نص السؤال", "options": ["خيار 1", "خيار 2", "خيار 3", "خيار 4"], "correctIndex": 0, "topic": "الموضوع الفرعي", "explanation": "شرح مختصر للإجابة الصحيحة"}]}
"@

    $payload = @{
      contents = @(@{ parts = @(@{ text = $prompt }) })
      generationConfig = @{
        responseMimeType = 'application/json'
        temperature      = 0.4
      }
    } | ConvertTo-Json -Depth 10

    $uri = "https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=$([Uri]::EscapeDataString($apiKey))"
    $res = Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($payload))
    $rawJsonText = $res.candidates[0].content.parts[0].text
    $parsed = $rawJsonText | ConvertFrom-Json
    Write-JsonResponse -Stream $Stream -StatusCode 200 -Obj $parsed
  } catch {
    $detail = $_.Exception.Message
    $status = 500
    if ($_.Exception.Response) {
      try {
        $status = [int]$_.Exception.Response.StatusCode
        $sr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $errBody = $sr.ReadToEnd()
        if ($errBody) {
          $errObj = $errBody | ConvertFrom-Json -ErrorAction SilentlyContinue
          if ($errObj.error.message) { $detail = $errObj.error.message } else { $detail = $errBody }
        }
      } catch {}
    }
    Write-JsonResponse -Stream $Stream -StatusCode $status -Obj @{
      error = "خطأ من Gemini API ($status): $detail"
    }
  }
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()

Write-Host "TeacherHub local server running at $BaseUrl"
Write-Host "Keep this window open while using the app."
if (-not $NoBrowser) {
  Start-Process $BaseUrl
}

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $stream.ReadTimeout = 2000
      $req = Read-HttpRequest -Stream $stream
      if (-not $req) { continue }

      if ($req.Path -eq '/api/health' -and $req.Method -eq 'GET') {
        Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{ ok = $true; app = 'teacher-hub' }
        continue
      }

      if ($req.Path -eq '/api/config' -and $req.Method -eq 'GET') {
        Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{
          supabaseUrl     = if ($env:SUPABASE_URL) { $env:SUPABASE_URL } else { '' }
          supabaseAnonKey = if ($env:SUPABASE_ANON_KEY) { $env:SUPABASE_ANON_KEY } else { '' }
          teacherWhatsapp = if ($env:TEACHER_WHATSAPP) { ($env:TEACHER_WHATSAPP -replace '\D', '') } else { '' }
          quizApiReady    = [bool]$env:GEMINI_API_KEY
        }
        continue
      }

      if ($req.Path -eq '/api/login' -and $req.Method -eq 'GET') {
        if (-not $env:TEACHER_PASSWORD) {
          # تشغيل محلي بدون كلمة مرور: اللوحة مفتوحة على جهاز المعلم فقط
          Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{ authenticated = $true; configured = $false }
        } else {
          $cookie = if ($req.Headers.ContainsKey('cookie')) { $req.Headers['cookie'] } else { '' }
          $isAuthed = [bool]($script:LocalTeacherToken -and $cookie -match "th_teacher=$([regex]::Escape($script:LocalTeacherToken))")
          Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{ authenticated = $isAuthed; configured = $true }
        }
        continue
      }

      if ($req.Path -eq '/api/login' -and $req.Method -eq 'POST') {
        if (-not $env:TEACHER_PASSWORD) {
          Write-JsonResponse -Stream $stream -StatusCode 503 -Obj @{
            code  = 'TEACHER_PASSWORD_NOT_SET'
            error = 'لم يتم ضبط كلمة مرور المعلم بعد. أضف متغير البيئة TEACHER_PASSWORD في إعدادات مشروع Vercel ثم أعد النشر (Redeploy).'
          }
          continue
        }
        $loginBody = if ($req.Body) { $req.Body | ConvertFrom-Json } else { [pscustomobject]@{} }
        if ([string]$loginBody.password -eq $env:TEACHER_PASSWORD) {
          $script:LocalTeacherToken = [guid]::NewGuid().ToString('N')
          Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{ ok = $true } -ExtraHeaders @{
            'Set-Cookie' = "th_teacher=$($script:LocalTeacherToken); Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
          }
        } else {
          Write-JsonResponse -Stream $stream -StatusCode 401 -Obj @{ error = 'كلمة المرور غير صحيحة.' }
        }
        continue
      }

      if ($req.Path -eq '/api/logout' -and $req.Method -eq 'POST') {
        $script:LocalTeacherToken = $null
        Write-JsonResponse -Stream $stream -StatusCode 200 -Obj @{ ok = $true } -ExtraHeaders @{
          'Set-Cookie' = 'th_teacher=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
        }
        continue
      }

      if ($req.Path -eq '/api/generate-quiz' -and $req.Method -eq 'POST') {
        Invoke-LocalGeminiQuiz -Req $req -Stream $stream
        continue
      }

      $relPath = if ($req.Path -eq '/') { 'index.html' } else { $req.Path.TrimStart('/') }
      $relPath = $relPath -replace '/', '\'
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $relPath))

      if (-not $fullPath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
        Write-HttpResponse -Stream $stream -StatusCode 403 -ContentType 'text/plain; charset=utf-8' -BodyBytes ([System.Text.Encoding]::UTF8.GetBytes('Forbidden'))
        continue
      }

      # روابط نظيفة مثل Vercel: /quiz يفتح quiz.html
      if (-not [System.IO.Path]::HasExtension($relPath)) {
        $htmlPath = "$fullPath.html"
        if (Test-Path $htmlPath -PathType Leaf) {
          $fullPath = $htmlPath
        }
      }

      if (-not (Test-Path $fullPath -PathType Leaf)) {
        $fullPath = Join-Path $Root 'index.html'
      }

      $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
      $mime = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { 'application/octet-stream' }
      $bytes = [System.IO.File]::ReadAllBytes($fullPath)
      Write-HttpResponse -Stream $stream -StatusCode 200 -ContentType $mime -BodyBytes $bytes
    } catch {
      # تجاهل أخطاء إغلاق المتصفح للاتصالات الخاملة حتى لا يتوقف الخادم
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
