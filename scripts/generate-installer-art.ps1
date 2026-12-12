# 生成 NSIS 侧边图（164x314, 24bpp BMP）。
# 用法：powershell -ExecutionPolicy Bypass -File scripts/generate-installer-art.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$iconPath = Join-Path $root 'build/icon-512.png'
$width = 164
$height = 314

function New-Sidebar([string]$outPath, [string]$tagline) {
  $bmp = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias

  # 深紫渐变背景（与应用主题一致）
  $rect = New-Object System.Drawing.Rectangle(0, 0, $width, $height)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(29, 24, 44),
    [System.Drawing.Color]::FromArgb(56, 46, 82),
    90)
  $g.FillRectangle($brush, $rect)

  # 应用图标（居中偏上）
  $icon = [System.Drawing.Image]::FromFile($iconPath)
  $g.DrawImage($icon, (New-Object System.Drawing.Rectangle(38, 82, 88, 88)))

  # 品牌名与标语
  $fontName = New-Object System.Drawing.Font('Microsoft YaHei', 26, [System.Drawing.FontStyle]::Bold)
  $fontTag = New-Object System.Drawing.Font('Microsoft YaHei', 10)
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $soft = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(190, 255, 255, 255))
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $g.DrawString('拾知', $fontName, $white, (New-Object System.Drawing.RectangleF(0, 186, $width, 44)), $fmt)
  $g.DrawString($tagline, $fontTag, $soft, (New-Object System.Drawing.RectangleF(0, 236, $width, 24)), $fmt)

  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $preview = [System.IO.Path]::ChangeExtension($outPath, '.preview.png')
  $bmp.Save($preview, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $brush.Dispose(); $icon.Dispose()
}

New-Sidebar (Join-Path $root 'build/installerSidebar.bmp') 'KnowGather'
New-Sidebar (Join-Path $root 'build/uninstallerSidebar.bmp') '直到再见'
Write-Host 'Sidebar bitmaps written to build/'
