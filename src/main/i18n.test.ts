import { afterEach, describe, expect, it } from 'vitest'
import { mt, setMainLocale } from './i18n'
import { notificationPresenter } from './friendNotifications'
import { buildTrayMenuTemplate } from './tray'
import type { FriendAlert } from './services/friendAlerts'

afterEach(() => {
  setMainLocale('en')
})

describe('main-process i18n', () => {
  it.each([
    ['ja', '待つ'],
    ['ja-JP', '待つ'],
    ['JA_jp', '待つ'],
    ['en-US', 'Wait'],
    ['fr', 'Wait'],
    ['', 'Wait']
  ])('an OS set to "%s" gets the words of its language, or English', (locale, word) => {
    setMainLocale(locale)
    expect(mt('recovery.wait')).toBe(word)
  })

  it('interpolates variables and leaves unknown placeholders intact', () => {
    expect(mt('notify.online.body', { name: 'Mika' })).toBe('Mika came online')
    expect(mt('notify.online.body')).toBe('{{name}} came online')
  })

  it('switches native copy to Japanese for a Japanese OS locale', () => {
    setMainLocale('ja-JP')
    expect(mt('notify.online.body', { name: 'Mika' })).toBe('Mikaがオンラインになりました')
    expect(mt('recovery.reload')).toBe('再読み込み')
    const labels = buildTrayMenuTemplate({
      isVisible: false,
      onShow: () => {},
      onHide: () => {},
      onQuit: () => {}
    }).map((item) => item.label)
    expect(labels).toEqual(['VRX を表示', undefined, 'VRX を終了'])
  })

  it('localizes friend notifications, including the hot-instance plural', () => {
    setMainLocale('ja')
    const hot = {
      type: 'hot-instance',
      friendCount: 3,
      worldName: 'The Black Cat (#12345)'
    } as unknown as FriendAlert
    expect(notificationPresenter(hot)).toEqual({
      title: 'フレンドが集まっています',
      body: 'The Black Catにフレンドが3人集まっています — 参加しますか？'
    })
  })
})
