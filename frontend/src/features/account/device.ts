const browsers: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Version\/.*Safari\//, 'Safari'],
]

const platforms: [RegExp, string][] = [
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
]

export function deviceInfo(agent: string) {
  const browser = browsers.find(([pattern]) => pattern.test(agent))?.[1]
  const platform = platforms.find(([pattern]) => pattern.test(agent))?.[1]
  const tablet =
    platform === 'iPad' || (platform === 'Android' && !agent.includes('Mobile'))

  return {
    name: [browser, platform].filter(Boolean).join(' · '),
    tablet,
    mobile: platform === 'iPhone' || platform === 'Android',
  }
}
