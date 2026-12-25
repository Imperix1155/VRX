import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AutoBackupStatus } from '@shared/autoBackup'

const autoBackupKey = ['auto-backup'] as const

/** The backup folder and the copies in it; undefined until main has answered.
 *  Main says when a check, a chosen folder or a restore changed them. */
export function useAutoBackupStatus(): AutoBackupStatus | undefined {
  const client = useQueryClient()
  useEffect(
    () =>
      window.vrx.onAutoBackupChanged(() => {
        const queryKey = autoBackupKey
        // A read under way may have looked at the folder before the change.
        void client.cancelQueries({ queryKey }).then(() => client.invalidateQueries({ queryKey }))
      }),
    [client]
  )
  return useQuery({
    queryKey: autoBackupKey,
    queryFn: () => window.vrx.getAutoBackup(),
    // Read on each visit: a copy can come or go by hand.
    gcTime: 0,
    retry: false,
    networkMode: 'always'
  }).data
}
