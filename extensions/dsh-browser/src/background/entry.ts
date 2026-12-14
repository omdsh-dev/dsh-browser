import { backgroundConnectionReady } from './index.ts'

// 浏览器重启时唤醒后台，即使 alarms 已经被浏览器清除。
chrome.runtime.onStartup.addListener(() => backgroundConnectionReady)
