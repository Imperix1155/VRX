import { z } from 'zod'
import { PERSON_ACTIONS } from '@shared/personActions'
import type { PersonActionsService } from '../services/personActions'
import { handle } from './handle'
import { person } from './schemas'

const press = z.strictObject({ ...person, action: z.enum(PERSON_ACTIONS) })

/** One press, one action, one person. The service decides whether it goes out. */
export function registerPersonActionHandler(service: PersonActionsService): void {
  handle('person-action', press, ({ platform, userId, action }) =>
    service.act(platform, userId, action)
  )
}
