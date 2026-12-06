function parseForumIds(value = '') {
  const ids = value.split(',').map((id) => id.trim()).filter(Boolean);
  if (ids.some((id) => !/^\d{17,20}$/.test(id))) {
    throw new Error('AUTO_REPLY_FORUM_IDS はフォーラム ID をカンマ区切りで指定してください');
  }
  return new Set(ids);
}

function getForumThreadPolicy(channel, settingsStore, forumIds) {
  if (!channel?.isThread?.() || !forumIds.has(channel.parentId)) return null;
  return { autoReply: settingsStore.getThreadAutoReply(channel.id) ?? true };
}

module.exports = { parseForumIds, getForumThreadPolicy };
