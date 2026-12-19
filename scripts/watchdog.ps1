# 백엔드와 프론트가 죽으면 다시 띄웁니다.
#
# 두 번 겪고 만들었습니다. 백엔드는 수집기를 겸하고 있어서 죽으면 그 시간의
# 분봉이 영영 없습니다 -- 나중에 받아올 방법이 없는 유일한 데이터입니다.
# 프론트는 Next dev가 힙을 계속 먹다 두 번 쓰러졌고, 그래서 지금은 프로덕션
# 빌드를 `npm run start`로 서빙합니다.
#
# 응답 여부로 판정합니다. 프로세스가 살아 있는지만 보면 멈춘 채 살아 있는 경우를
# 놓칩니다.
#
# 백엔드를 띄우는 일은 직접 하지 않고 start-collector.ps1에 맡깁니다. 같은 일을 하는
# 코드가 둘이면 로그 위치가 갈리고(여기는 collector.log, 저기는 logs/server-<날짜>.log),
# 무엇보다 로그온 직후 스케줄러의 start-collector와 이 스크립트가 같은 초에 백엔드를
# 하나씩 띄웠습니다(2026-09-09, 진 쪽은 EADDRINUSE). start-collector가 뮤텍스로
# 한 번에 하나만 돌게 하므로 이쪽은 그걸 부르기만 하면 됩니다. 뮤텍스가 잡혀 있으면
# 누군가 지금 띄우는 중이라는 뜻이니 죽이지도 띄우지도 않고 다음 바퀴를 기다립니다.
#
# 로그온할 때 자동으로 뜹니다(HKCU\...\Run의 "DATE watchdog"). 수동으로 돌리려면:
#
#   powershell -ExecutionPolicy Bypass -File scripts\watchdog.ps1

$backend = "C:\Users\Pangwoo\date-platform-backend"
$frontend = "C:\Users\Pangwoo\date-platform"
$log = "$backend\watchdog.log"
$container = "date-platform-postgres"

function Write-Line($text) {
  $line = "{0}  {1}" -f (Get-Date -Format "MM-dd HH:mm:ss"), $text
  Add-Content -Path $log -Value $line
}

function Test-Endpoint($url, $timeout) {
  try {
    return (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $timeout).StatusCode -eq 200
  } catch { return $false }
}

# 백엔드는 DB 없이는 살아날 수 없습니다. 부팅 직후에는 도커가 아직 안 떠 있으므로,
# 이걸 확인하지 않으면 매분 백엔드를 띄웠다 죽이기만 반복합니다.
function Test-Database {
  try {
    $state = docker inspect $container --format '{{.State.Running}}' 2>$null
    return $state -eq "true"
  } catch { return $false }
}

# start-collector.ps1이 잡는 뮤텍스입니다. 잡을 수 있으면 아무도 백엔드를 띄우는
# 중이 아닙니다 -- 곧바로 놓아서 start-collector 쪽이 잡게 둡니다.
<#
  start-collector.ps1을 부르고 그 프로세스 하나만 기다립니다.

  예전에는 `& powershell.exe ... | Out-Null`로 불렀습니다. 그러면 자식 powershell의
  stdout이 이 워치독으로 이어진 파이프가 되고, start-collector가 Start-Process로 띄운
  node가 그 파이프 핸들을 물려받습니다. Out-Null은 파이프가 닫힐 때까지 기다리므로
  start-collector가 끝나도 node가 살아 있는 한 영원히 돌아오지 않습니다.
  2026-12-19 23:47 재기동 뒤 워치독이 그렇게 멈춰 프론트(:3000)를 안 띄웠습니다.
  파이프 없이 띄우고 그 프로세스만 기다립니다(Start-Process -Wait는 PS 5.1에서
  자손까지 기다리므로 쓰지 않습니다). 10분이 지나면 기다림을 접고 루프로 돌아갑니다.
#>
function Invoke-StartCollector {
  $proc = Start-Process -FilePath "powershell.exe" -PassThru -WindowStyle Hidden -ArgumentList @(
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", "`"$backend\scripts\start-collector.ps1`""
  )
  if (-not $proc.WaitForExit(600000)) {
    Write-Line "start-collector still running after 10 min - moving on"
  }
}

function Test-StartInProgress {
  $lock = New-Object System.Threading.Mutex($false, "Global\DateCollectorStart")

  try {
    if ($lock.WaitOne(0)) {
      $lock.ReleaseMutex()
      return $false
    }

    return $true
  } catch [System.Threading.AbandonedMutexException] {
    $lock.ReleaseMutex()
    return $false
  } finally {
    $lock.Dispose()
  }
}

# 로그온 시 자동 실행이라 손으로 한 번 더 돌리면 둘이 겹칩니다. 서로 상대를
# 재시작하며 싸우게 되므로 먼저 뜬 쪽만 남깁니다.
#
# 커맨드라인으로 찾으면 안 됩니다 -- 이 스크립트를 띄우는 셸의 커맨드라인에도
# watchdog.ps1이 들어 있어서, 자기를 띄운 부모를 "이미 도는 워치독"으로 오인하고
# 곧바로 종료합니다. 실제로 그렇게 두 번 죽었습니다. PID를 파일에 적어 둡니다.
$pidFile = "$backend\watchdog.pid"

if (Test-Path $pidFile) {
  $prior = Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1
  $alive = if ($prior) { Get-Process -Id $prior -ErrorAction SilentlyContinue } else { $null }

  if ($alive -and $alive.ProcessName -match "powershell|pwsh") {
    Write-Line "another watchdog is already running ($prior) - exiting"
    exit
  }
}

Set-Content -Path $pidFile -Value $PID
Write-Line "watchdog on (pid $PID)"

<#
  DB가 없을 때 무엇을 하는가.

  **예전에는 기다리기만 했습니다.** 부팅 직후 도커가 아직 안 뜬 상황을 염두에 둔
  것이었는데, 도커가 *도중에* 죽는 경우를 그대로 방치했습니다. 2026-09-25 01:57에
  도커 데스크톱이 꺼지자 Postgres가 사라지고 백엔드가 DB를 잃었는데, 워치독은
  30초마다 "database not up yet - waiting"만 찍으며 35분을 보냈습니다. 미국 정규장
  한가운데였고 그 시간의 장중 표본은 되받을 수 없습니다. 사람이 와서 손으로 켤 때까지
  아무도 못 살리는 구조였습니다.

  정작 도커 데스크톱을 띄우는 코드는 start-collector.ps1 안에 있습니다. 그러니
  기다리지 말고 그걸 부르면 됩니다. 이 루프가 거기까지 못 갔던 것뿐입니다.

  부팅 직후를 배려하던 원래 의도는 유지합니다 -- **한 번은 그냥 기다립니다.**
  로그온 때는 start-collector가 어차피 곧 뜨고, 그때 이쪽이 끼어들면 둘이 같은 초에
  도커를 켜려 듭니다. 두 바퀴째에도 DB가 없으면 그때는 우리가 부릅니다.

  같은 것을 반복해서 부르지 않도록 시도 간격을 둡니다. 도커 데스크톱은 뜨는 데
  1~2분이 걸리고, start-collector 자신도 그만큼 기다립니다.
#>
$databaseMissingRounds = 0
$lastDatabaseStart = [DateTime]::MinValue
# 오늘 밤 측정을 이미 돌렸는가. 기계가 켜진 동안만 기억하면 됩니다 -- 재부팅되면
# 그날 20:10이 지났어도 한 번 더 도는 편이 안 도는 것보다 낫습니다.
$lastNightlyDate = [DateTime]::MinValue

while ($true) {
  if (-not (Test-Database)) {
    $databaseMissingRounds += 1

    if ($databaseMissingRounds -le 1) {
      Write-Line "database not up yet - waiting one round"
      Start-Sleep -Seconds 30
      continue
    }

    if (Test-StartInProgress) {
      Write-Line "database down but a start-collector is running - leaving it to that"
      Start-Sleep -Seconds 30
      continue
    }

    if (((Get-Date) - $lastDatabaseStart).TotalMinutes -lt 5) {
      Write-Line "database still down - waiting out the last start attempt"
      Start-Sleep -Seconds 30
      continue
    }

    Write-Line "database down - starting docker through start-collector"
    $lastDatabaseStart = Get-Date
    Invoke-StartCollector
    Start-Sleep -Seconds 30
    continue
  }

  if ($databaseMissingRounds -gt 0) {
    Write-Line "database is back"
    $databaseMissingRounds = 0
  }

  # 백엔드 먼저. 프론트가 이걸 부르므로 순서가 중요합니다.
  if (-not (Test-Endpoint "http://localhost:4010/api/market-board" 120)) {
    if (Test-StartInProgress) {
      Write-Line "backend down but a start-collector is running - leaving it to that"
      Start-Sleep -Seconds 30
      continue
    }

    Write-Line "backend down - restarting through start-collector"
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
      Where-Object { $_.CommandLine -like "*src/server.mjs*" } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 3
    Invoke-StartCollector
    Start-Sleep -Seconds 20
  }

  if (-not (Test-Endpoint "http://localhost:3000/" 120)) {
    Write-Line "frontend down - restarting"
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
      Where-Object { $_.CommandLine -like "*next*" } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 3
    Start-Process -FilePath "npm.cmd" -ArgumentList "run","start" -WorkingDirectory $frontend `
      -RedirectStandardOutput "$frontend\web.log" -RedirectStandardError "$frontend\web.err.log" `
      -WindowStyle Hidden
    Start-Sleep -Seconds 15
  }

  <#
    장이 완전히 끝난 뒤(20:10) 다시 재는 것들.

    사용자가 매일·주간·월간으로 짝꿍 수급 측정을 다시 돌려 달라고 했습니다
    (2026-09-27). 클로드 세션 크론은 7일에 만료되고 토요일 종료 때 사라져서 한 달
    뒤 약속을 못 지킵니다. 그래서 잊지 않는 쪽은 여기 두고, 사람에게 말하는 쪽만
    클로드가 합니다. 이 루프는 이미 1분마다 돌고 로그온 때 자동으로 뜨므로 새
    자동 기동 항목을 만들 필요가 없습니다.

    하루 한 번만 돌게 날짜를 기억합니다 -- 루프가 1분마다 오므로 시각만 보면
    20:10~20:59 사이에 쉰 번 돕니다.
  #>
  if ((Get-Date).Hour -eq 20 -and (Get-Date).Minute -ge 10 -and $lastNightlyDate -ne (Get-Date).Date) {
    $lastNightlyDate = (Get-Date).Date
    Write-Line "nightly measures"
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass `
      -File "$backend\scripts\run-nightly-measures.ps1" | Out-Null
  }

  Start-Sleep -Seconds 60
}
