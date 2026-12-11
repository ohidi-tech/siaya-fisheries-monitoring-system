$ErrorActionPreference = 'Stop'

$projectRoot = $PSScriptRoot
Set-Location $projectRoot

if (-not (Test-Path (Join-Path $projectRoot 'package.json'))) {
    throw "package.json was not found in $projectRoot"
}

$securePassword = $null
$passwordPointer = [IntPtr]::Zero
$password = $null
$encodedPassword = $null
$encodedUsername = $null

try {
    $securePassword = Read-Host 'Atlas database password' -AsSecureString
    if ($securePassword.Length -eq 0) {
        throw 'A database password is required.'
    }

    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    $encodedUsername = [Uri]::EscapeDataString('fredohidi_db_user')
    $encodedPassword = [Uri]::EscapeDataString($password)

    $env:MONGODB_URI = "mongodb+srv://${encodedUsername}:${encodedPassword}@cluster0.kks7dcq.mongodb.net/fisheries?retryWrites=true&w=majority&authSource=admin"
    Write-Host 'Starting the backend as database user fredohidi_db_user (password is not saved to disk).'
    npm run server
}
finally {
    if ($passwordPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    }
    if ($null -ne $securePassword) {
        $securePassword.Dispose()
    }
    Remove-Item Env:MONGODB_URI -ErrorAction SilentlyContinue
    $password = $null
    $encodedPassword = $null
    $encodedUsername = $null
}
