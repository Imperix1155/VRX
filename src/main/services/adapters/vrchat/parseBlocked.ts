import { listIn, readList, record, text, type ReadList } from '../replyFields'

/**
 * `GET /auth/user/playermoderations`: everything the user did about others
 * (mutes, blocks, turned-off interactions), as VRCX asks for it. Whom they
 * block, by id.
 */
export function parseVrcBlockList(value: unknown): ReadList<string> {
  const blocks = listIn(value).filter((entry) => record(entry)?.type === 'block')
  return readList(
    blocks,
    (entry) => text(record(entry)?.targetUserId),
    (id) => id
  )
}
