/**
 * The JavaScript shim injected into an extension's isolated world (content scripts)
 * or main world (extension pages and the hidden background page). It is a string so
 * the same source can be evaluated in any world without bundling a second runtime.
 *
 * The only bridge to the main process is `window.__nccExtensionBridge`, which the
 * preload exposes through contextBridge. Page JavaScript cannot see it.
 */

export const EXTENSION_SHIM = String.raw`
(function () {
  var bridge = window.__nccExtensionBridge
  if (!bridge) return
  delete window.__nccExtensionBridge

  var listeners = Object.create(null)

  function addListener(kind, fn) {
    if (typeof fn !== 'function') return
    var list = listeners[kind] || (listeners[kind] = [])
    if (list.indexOf(fn) === -1) list.push(fn)
  }

  function removeListener(kind, fn) {
    var list = listeners[kind]
    if (!list) return
    var index = list.indexOf(fn)
    if (index >= 0) list.splice(index, 1)
  }

  function emit(kind, args) {
    var list = (listeners[kind] || []).slice()
    for (var index = 0; index < list.length; index += 1) {
      try {
        list[index].apply(null, args)
      } catch (error) {
        setTimeout(function () { throw error }, 0)
      }
    }
  }

  var runtime = {
    id: bridge.id,
    lastError: null,
    getURL: function (path) { return bridge.getURL(path) },
    getManifest: function () { return bridge.manifest },
    getPlatformInfo: function (callback) {
      var info = { os: 'linux', arch: 'x86-64', nacl_arch: 'x86-64' }
      if (typeof callback === 'function') { callback(info); return }
      return Promise.resolve(info)
    },
    closePanel: function () { return bridge.invoke('ncc.panel.close', []) },
    setPanelWidth: function (width) { return bridge.invoke('ncc.panel.resize', [width]) },
    openIdentitySettings: function () { return bridge.invoke('ncc.identity.open-settings', []) },
    sendMessage: function (message, callback) {
      return finish(bridge.invoke('runtime.sendMessage', [message]), callback)
    },
    connect: function () {
      throw new Error('runtime.connect ports are not supported yet')
    },
    onMessage: {
      addListener: function (fn) { addListener('runtime.message', fn) },
      removeListener: function (fn) { removeListener('runtime.message', fn) },
      hasListener: function (fn) { return (listeners['runtime.message'] || []).indexOf(fn) >= 0 }
    },
    onInstalled: {
      addListener: function (fn) { addListener('runtime.installed', fn) },
      removeListener: function (fn) { removeListener('runtime.installed', fn) }
    },
    onStartup: {
      addListener: function (fn) { addListener('runtime.startup', fn) },
      removeListener: function (fn) { removeListener('runtime.startup', fn) }
    }
  }

  function finish(promise, callback, fallback) {
    if (typeof callback !== 'function') return promise
    promise.then(
      function (value) { callback(value) },
      function (error) {
        runtime.lastError = { message: error && error.message ? error.message : String(error) }
        callback(fallback)
        setTimeout(function () { runtime.lastError = null }, 0)
      }
    )
  }

  function storageArea(area) {
    return {
      get: function (keys, callback) {
        return finish(bridge.invoke('storage.get', [area, keys]), callback, {})
      },
      set: function (items, callback) {
        return finish(bridge.invoke('storage.set', [area, items]), callback)
      },
      remove: function (keys, callback) {
        return finish(bridge.invoke('storage.remove', [area, keys]), callback)
      },
      clear: function (callback) {
        return finish(bridge.invoke('storage.clear', [area]), callback)
      }
    }
  }

  var storage = {
    local: storageArea('local'),
    sync: storageArea('sync'),
    session: storageArea('session'),
    onChanged: {
      addListener: function (fn) { addListener('storage.changed', fn) },
      removeListener: function (fn) { removeListener('storage.changed', fn) }
    }
  }

  var tabs = {
    query: function (query, callback) {
      return finish(bridge.invoke('tabs.query', [query || {}]), callback, [])
    },
    get: function (tabId, callback) {
      return finish(bridge.invoke('tabs.get', [tabId]), callback)
    },
    create: function (props, callback) {
      return finish(bridge.invoke('tabs.create', [props || {}]), callback)
    },
    sendMessage: function (tabId, message, callback) {
      return finish(bridge.invoke('tabs.sendMessage', [tabId, message]), callback)
    },
    reload: function (tabId, callback) {
      return finish(bridge.invoke('tabs.reload', [tabId]), callback)
    },
    update: function (tabId, props, callback) {
      return finish(bridge.invoke('tabs.update', [tabId, props || {}]), callback)
    },
    remove: function (tabId, callback) {
      return finish(bridge.invoke('tabs.remove', [tabId]), callback)
    }
  }

  var scripting = {
    executeScript: function (injection, callback) {
      return finish(bridge.invoke('scripting.executeScript', [injection || {}]), callback, [])
    }
  }

  var action = {
    setBadgeText: function (details, callback) {
      return finish(bridge.invoke('action.setBadgeText', [details || {}]), callback)
    },
    onClicked: {
      addListener: function (fn) { addListener('action.clicked', fn) },
      removeListener: function (fn) { removeListener('action.clicked', fn) }
    }
  }

  var contextMenus = {
    onClicked: {
      addListener: function (fn) { addListener('contextMenus.clicked', fn) },
      removeListener: function (fn) { removeListener('contextMenus.clicked', fn) }
    },
    create: function (props, callback) {
      return finish(bridge.invoke('contextMenus.create', [props || {}]), callback)
    },
    remove: function (id, callback) {
      return finish(bridge.invoke('contextMenus.remove', [id]), callback)
    },
    removeAll: function (callback) {
      return finish(bridge.invoke('contextMenus.removeAll', []), callback)
    }
  }

  var notifications = {
    create: function (id, options, callback) {
      if (id && typeof id === 'object') {
        callback = options
        options = id
        id = ''
      }
      return finish(bridge.invoke('notifications.create', [id || '', options || {}]), callback, '')
    }
  }

  var i18n = {
    getMessage: function (key, substitutions) {
      var messages = bridge.i18n || {}
      var value = messages[key]
      if (typeof value !== 'string') return ''
      if (!substitutions) return value
      var list = Array.isArray(substitutions) ? substitutions : [substitutions]
      return value.replace(/\$([1-9])/g, function (_, index) {
        return list[Number(index) - 1] == null ? '' : String(list[Number(index) - 1])
      })
    }
  }

  var chrome = {
    runtime: runtime,
    storage: storage,
    tabs: tabs,
    scripting: scripting,
    action: action,
    contextMenus: contextMenus,
    notifications: notifications,
    i18n: i18n,
    extension: {
      getURL: runtime.getURL,
      getBackgroundPage: function () { return null },
      lastError: null
    }
  }

  var nostr = {
    getPublicKey: function () { return bridge.invoke('nostr.getPublicKey', []) },
    getProfile: function (pubkey, relays) { return bridge.invoke('nostr.getProfile', [pubkey, relays]) },
    signEvent: function (event) { return bridge.invoke('nostr.signEvent', [event]) },
    getRelays: function () { return bridge.invoke('nostr.getRelays', []) },
    requestEvents: function (relays, filters) { return bridge.invoke('nostr.requestEvents', [relays, filters]) },
    requestEventsReport: function (relays, filter) { return bridge.invoke('nostr.requestEventsReport', [relays, filter]) },
    publishEvent: function (relays, event) { return bridge.invoke('nostr.publishEvent', [relays, event]) },
    nip04: {
      encrypt: function (peer, plaintext) {
        return bridge.invoke('nostr.nip04Encrypt', [peer, plaintext])
      },
      decrypt: function (peer, ciphertext) {
        return bridge.invoke('nostr.nip04Decrypt', [peer, ciphertext])
      }
    },
    nip44: {
      encrypt: function (peer, plaintext) {
        return bridge.invoke('nostr.nip44Encrypt', [peer, plaintext])
      },
      decrypt: function (peer, ciphertext) {
        return bridge.invoke('nostr.nip44Decrypt', [peer, ciphertext])
      }
    }
  }

  var blossom = {
    groupImageRequest: function (request) { return bridge.invoke('blossom.groupImageRequest', [request]) },
    mediaRequest: function (request) { return bridge.invoke('blossom.mediaRequest', [request]) },
    backupRequest: function (request) { return bridge.invoke('blossom.backupRequest', [request]) }
  }

  var vault = {
    getWhiteNoiseRecovery: function (pubkey) { return bridge.invoke('vault.whiteNoiseRecoveryGet', [pubkey]) },
    setWhiteNoiseRecovery: function (pubkey, record) { return bridge.invoke('vault.whiteNoiseRecoverySet', [pubkey, record]) }
  }

  var contacts = {
    state: function () { return bridge.invoke('contacts.state', []) },
    refresh: function () { return bridge.invoke('contacts.refresh', []) }
  }

  var marmot = {
    listAccounts: function () { return bridge.invoke('marmot.list_accounts', []) },
    configureRelays: function (relays) { return bridge.invoke('marmot.configure_relays', [{ relays: relays }]) },
    attachExternalSigner: function (publicKey) {
      return bridge.invoke('marmot.attach_external_signer', [{ public_key: publicKey }])
    },
    linkedDevices: function (accountRef) {
      return bridge.invoke('marmot.linked_devices', [{ account_ref: accountRef }])
    },
    deviceLinkSnapshot: function (accountRef) {
      return bridge.invoke('marmot.device_link_snapshot', [{ account_ref: accountRef }])
    },
    startDeviceLink: function (accountRef) {
      return bridge.invoke('marmot.start_device_link', [{ account_ref: accountRef }])
    },
    confirmDeviceLinkMatch: function (accountRef) {
      return bridge.invoke('marmot.confirm_device_link_match', [{ account_ref: accountRef }])
    },
    cancelDeviceLink: function (accountRef) {
      return bridge.invoke('marmot.cancel_device_link', [{ account_ref: accountRef }])
    },
    linkDevice: function (accountRef, promptId, label, addToAllChats, bringHistory) {
      return bridge.invoke('marmot.link_device', [{ account_ref: accountRef, prompt_id: promptId, label: label, add_to_all_chats: addToAllChats !== false, bring_history: bringHistory !== false }])
    },
    declineDeviceLink: function (accountRef, promptId) {
      return bridge.invoke('marmot.decline_device_link', [{ account_ref: accountRef, prompt_id: promptId }])
    },
    renameLinkedDevice: function (accountRef, slotIdHex, label) {
      return bridge.invoke('marmot.rename_linked_device', [{ account_ref: accountRef, slot_id_hex: slotIdHex, label: label }])
    },
    updateLinkedDeviceSettings: function (accountRef, slotIdHex, settings) {
      settings = settings || {}
      return bridge.invoke('marmot.update_linked_device_settings', [{ account_ref: accountRef, slot_id_hex: slotIdHex, add_to_all_chats: settings.addToAllChats, bring_history: settings.bringHistory, keep_while_inactive: settings.keepWhileInactive }])
    },
    removeLinkedDevice: function (accountRef, slotIdHex) {
      return bridge.invoke('marmot.remove_linked_device', [{ account_ref: accountRef, slot_id_hex: slotIdHex }])
    },
    uploadMedia: function (accountRef, groupIdHex, attachments, caption, tags) {
      return bridge.invoke('marmot.upload_media', [{ account_ref: accountRef, group_id_hex: groupIdHex, attachments: attachments || [], caption: caption || null, tags: tags || [] }])
    },
    downloadMedia: function (accountRef, groupIdHex, tag, sourceEpoch) {
      return bridge.invoke('marmot.download_media', [{ account_ref: accountRef, group_id_hex: groupIdHex, tag: tag || [], source_epoch: sourceEpoch }])
    },
    createGroup: function (accountRef, name, description, disappearingMessageSecs, initialImage) {
      return bridge.invoke('marmot.create_group', [{ account_ref: accountRef, name: name, description: description || '', disappearing_message_secs: disappearingMessageSecs || 0, initial_image: initialImage || null }])
    },
    startDirectConversation: function (accountRef, peerAccountId) {
      return bridge.invoke('marmot.start_direct_conversation', [{ account_ref: accountRef, peer_account_id: peerAccountId }])
    },
    publishKeyPackage: function (accountRef) {
      return bridge.invoke('marmot.publish_key_package', [{ account_ref: accountRef }])
    },
    createPoll: function (accountRef, groupIdHex, question, options, pollType) {
      return bridge.invoke('marmot.create_poll', [{ account_ref: accountRef, group_id_hex: groupIdHex, question: question, options: options || [], poll_type: pollType }])
    },
    castPollVote: function (accountRef, groupIdHex, pollEventId, optionIds) {
      return bridge.invoke('marmot.cast_poll_vote', [{ account_ref: accountRef, group_id_hex: groupIdHex, poll_event_id: pollEventId, option_ids: optionIds || [] }])
    },
    deleteMessage: function (accountRef, groupIdHex, targetMessageId) {
      return bridge.invoke('marmot.delete_message', [{ account_ref: accountRef, group_id_hex: groupIdHex, target_message_id: targetMessageId }])
    },
    discardFailedSend: function (accountRef, groupIdHex, messageIdHex) {
      return bridge.invoke('marmot.discard_failed_send', [{ account_ref: accountRef, group_id_hex: groupIdHex, message_id_hex: messageIdHex }])
    },
    reactToMessage: function (accountRef, groupIdHex, targetMessageId, emoji) {
      return bridge.invoke('marmot.react_to_message', [{ account_ref: accountRef, group_id_hex: groupIdHex, target_message_id: targetMessageId, emoji: emoji }])
    },
    unreactFromMessage: function (accountRef, groupIdHex, targetMessageId, emoji) {
      return bridge.invoke('marmot.unreact_from_message', [{ account_ref: accountRef, group_id_hex: groupIdHex, target_message_id: targetMessageId, emoji: emoji }])
    },
    pollVotes: function (accountRef, groupIdHex, pollEventId, after, limit) {
      var cursor = after || {}
      return bridge.invoke('marmot.poll_votes', [{ account_ref: accountRef, group_id_hex: groupIdHex, poll_event_id: pollEventId, after_voted_at: cursor.voted_at, after_voter: cursor.voter, limit: limit || 200 }])
    },
    updateGroupImage: function (accountRef, groupIdHex, plaintextBase64, mediaType) {
      return bridge.invoke('marmot.update_group_image', [{ account_ref: accountRef, group_id_hex: groupIdHex, plaintext_base64: plaintextBase64 || '', media_type: mediaType || '' }])
    },
    downloadGroupImage: function (accountRef, groupIdHex) {
      return bridge.invoke('marmot.download_group_image', [{ account_ref: accountRef, group_id_hex: groupIdHex }])
    },
    accountOverview: function (accountRef) {
      return bridge.invoke('marmot.account_overview', [{ account_ref: accountRef }])
    },
    checkAccountRelays: function (accountRef) {
      return bridge.invoke('marmot.check_account_relays', [{ account_ref: accountRef }])
    },
    waitForUpdate: function () {
      return bridge.invoke('marmot.wait_for_update', [{}])
    },
    timelineMessages: function (accountRef, groupIdHex, page) {
      var options = page || {}
      return bridge.invoke('marmot.timeline_messages', [{ account_ref: accountRef, group_id_hex: groupIdHex, limit: options.limit, before: options.before, before_message_id: options.before_message_id, attachment_type: options.attachment_type }])
    },
    groupDetails: function (accountRef, groupIdHex) {
      return bridge.invoke('marmot.group_details', [{ account_ref: accountRef, group_id_hex: groupIdHex }])
    },
    quarantinedGroups: function (accountRef) {
      return bridge.invoke('marmot.quarantined_groups', [{ account_ref: accountRef }])
    },
    retryGroupHydration: function (accountRef, groupIdHex) {
      return bridge.invoke('marmot.retry_group_hydration', [{ account_ref: accountRef, group_id_hex: groupIdHex }])
    },
    groupMemberIdsPage: function (accountRef, groupIdsHex) {
      return bridge.invoke('marmot.group_member_ids_page', [{ account_ref: accountRef, group_ids_hex: groupIdsHex }])
    },
    smartFolderChatIds: function (accountRef, filter) {
      return bridge.invoke('marmot.smart_folder_chat_ids', [{ account_ref: accountRef, filter: filter }])
    },
    updateGroupRelays: function (accountRef, groupIdHex, relays) {
      return bridge.invoke('marmot.update_group_relays', [{ account_ref: accountRef, group_id_hex: groupIdHex, relays: relays }])
    },
    enableGroupMedia: function (accountRef, groupIdHex, servers) {
      return bridge.invoke('marmot.enable_group_media', [{ account_ref: accountRef, group_id_hex: groupIdHex, servers: servers }])
    },
    updateGroupProfile: function (accountRef, groupIdHex, name, description) {
      return bridge.invoke('marmot.update_group_profile', [{ account_ref: accountRef, group_id_hex: groupIdHex, name: name, description: description }])
    },
    updateMessageRetention: function (accountRef, groupIdHex, disappearingMessageSecs) {
      return bridge.invoke('marmot.update_message_retention', [{ account_ref: accountRef, group_id_hex: groupIdHex, disappearing_message_secs: disappearingMessageSecs }])
    },
    removeGroupMember: function (accountRef, groupIdHex, memberIdHex) {
      return bridge.invoke('marmot.remove_group_member', [{ account_ref: accountRef, group_id_hex: groupIdHex, member_id_hex: memberIdHex }])
    },
    setGroupMemberAdmin: function (accountRef, groupIdHex, memberIdHex, isAdmin) {
      return bridge.invoke('marmot.set_group_member_admin', [{ account_ref: accountRef, group_id_hex: groupIdHex, member_id_hex: memberIdHex, is_admin: Boolean(isAdmin) }])
    },
    inviteGroupMembers: function (accountRef, groupIdHex, memberIdsHex, initialAdminIdsHex) {
      return bridge.invoke('marmot.invite_group_members', [{ account_ref: accountRef, group_id_hex: groupIdHex, member_ids_hex: memberIdsHex || [], initial_admin_ids_hex: initialAdminIdsHex || [] }])
    },
    groupInviteDeliveries: function (accountRef, groupIdHex) {
      return bridge.invoke('marmot.group_invite_deliveries', [{ account_ref: accountRef, group_id_hex: groupIdHex }])
    },
    allInviteDeliveries: function (accountRef) {
      return bridge.invoke('marmot.all_invite_deliveries', [{ account_ref: accountRef }])
    },
    pendingWelcomeDeliveries: function (accountRef) {
      return bridge.invoke('marmot.pending_welcome_deliveries', [{ account_ref: accountRef }])
    },
    redeliverWelcome: function (accountRef, messageIdHex) {
      return bridge.invoke('marmot.redeliver_welcome', [{ account_ref: accountRef, message_id_hex: messageIdHex }])
    },
    sendText: function (accountRef, groupIdHex, content, tags, replyToMessageId) {
      return bridge.invoke('marmot.send_text', [{ account_ref: accountRef, group_id_hex: groupIdHex, content: content, tags: tags || [], reply_to_message_id: replyToMessageId }])
    },
    chatAction: function (accountRef, groupIdHex, action, enabled, messageIdHex) {
      return bridge.invoke('marmot.chat_action', [{ account_ref: accountRef, group_id_hex: groupIdHex, action: action, enabled: Boolean(enabled), message_id_hex: messageIdHex }])
    },
    beginExternalSignerOnboarding: function (publicKey, options) {
      return bridge.invoke('marmot.begin_external_signer_onboarding', [{ public_key: publicKey, options: options || {} }])
    },
    onboardingSnapshot: function (accountRef) {
      return bridge.invoke('marmot.onboarding_snapshot', [{ account_ref: accountRef }])
    },
    accountInboxRelays: function (accountRef) {
      return bridge.invoke('marmot.account_inbox_relays', [{ account_ref: accountRef }])
    },
    republishAccountInboxRelays: function (accountRef) {
      return bridge.invoke('marmot.republish_account_inbox_relays', [{ account_ref: accountRef }])
    },
    setAccountInboxRelays: function (accountRef, relays) {
      return bridge.invoke('marmot.set_account_inbox_relays', [{ account_ref: accountRef, relays: relays || [] }])
    },
    runOnboarding: function (accountRef) {
      return Promise.all([nostr.getPublicKey()]).then(function (values) {
        return bridge.invoke('marmot.run_onboarding', [{ account_ref: accountRef, public_key: values[0] }])
      })
    },
    acknowledgeOnboardingSingleDevice: function (accountRef, revision, recoveryEpoch) {
      return bridge.invoke('marmot.acknowledge_onboarding_single_device', [{
        account_ref: accountRef,
        revision: revision,
        recovery_epoch: recoveryEpoch || null
      }])
    },
    onboardingAction: function (accountRef, action, step, revision, recoveryEpoch, edit) {
      return bridge.invoke('marmot.onboarding_action', [{
        account_ref: accountRef,
        action: action,
        step: step,
        revision: revision,
        recovery_epoch: recoveryEpoch || null,
        edit: edit || null
      }])
    },
    cancelOnboarding: function (accountRef) {
      return bridge.invoke('marmot.cancel_onboarding', [{ account_ref: accountRef }])
    }
  }

  var ncc = {
    version: 1,
    nostr: nostr,
    blossom: blossom,
    vault: vault,
    contacts: contacts,
    marmot: marmot,
    runtime: {
      getURL: runtime.getURL,
      closePanel: runtime.closePanel,
      setPanelWidth: runtime.setPanelWidth,
      openIdentitySettings: runtime.openIdentitySettings
    },
    storage: { private: storageArea('private') }
  }

  function dispatchMessage(payload) {
    return new Promise(function (resolve) {
      var handlers = (listeners['runtime.message'] || []).slice()
      if (!handlers.length) {
        resolve(undefined)
        return
      }
      var done = false
      var timer = setTimeout(function () { finish(undefined) }, 5000)
      function finish(value) {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(value)
      }
      function sendResponse(value) { finish(value) }
      for (var index = 0; index < handlers.length; index += 1) {
        try {
          var returned = handlers[index](payload.message, payload.sender, sendResponse)
          if (returned && typeof returned.then === 'function') {
            returned.then(
              function (value) { if (value !== undefined) finish(value) },
              function (error) { finish({ __nccError: String(error) }) }
            )
          }
        } catch (error) {
          finish({ __nccError: String(error) })
          return
        }
      }
    })
  }

  globalThis.__nccDispatch = function (kind, payload) {
    if (kind === 'runtime.message') return dispatchMessage(payload)
    if (kind === 'storage.changed') {
      emit('storage.changed', [payload.changes || {}, payload.area || 'local'])
      return undefined
    }
    if (kind === 'action.clicked') {
      emit('action.clicked', [payload.tab])
      return undefined
    }
    if (kind === 'contextMenus.clicked') {
      emit('contextMenus.clicked', [payload, payload.tab])
      return undefined
    }
    if (kind === 'runtime.installed') {
      emit('runtime.installed', [payload])
      return undefined
    }
    if (kind === 'runtime.startup') {
      emit('runtime.startup', [])
      return undefined
    }
    return undefined
  }

  globalThis.chrome = chrome
  globalThis.browser = chrome
  globalThis.ncc = ncc
})()
`
