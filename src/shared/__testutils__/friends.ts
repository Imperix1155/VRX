import type { CvrFriend, InstanceInfo, VrcFriend } from '@shared/types'

/** A public instance, with what the test says about it. */
export function instanceInfo(facts: Partial<InstanceInfo> = {}): InstanceInfo {
  return {
    worldId: 'wrld_1',
    instanceId: '100',
    worldName: 'The Great Pug',
    thumbnailUrl: null,
    type: 'public',
    openness: 'public',
    isGroup: false,
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null,
    ...facts
  }
}

/** A VRChat friend, offline unless the test says otherwise. */
export function vrcFriend(facts: Partial<VrcFriend> = {}): VrcFriend {
  return {
    platform: 'vrchat',
    platformUserId: 'usr_a',
    displayName: 'Ada',
    avatarUrl: null,
    presence: { state: 'offline' },
    instance: null,
    status: 'online',
    statusDescription: null,
    trustRank: null,
    ...facts
  }
}

/** A ChilloutVR friend, offline unless the test says otherwise. */
export function cvrFriend(facts: Partial<CvrFriend> = {}): CvrFriend {
  return {
    platform: 'chilloutvr',
    platformUserId: 'cvr-1',
    displayName: 'Kai',
    avatarUrl: null,
    presence: { state: 'offline' },
    instance: null,
    status: null,
    statusDescription: null,
    trustRank: null,
    ...facts
  }
}
