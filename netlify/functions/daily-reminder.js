const wp = require('./_webpush.js');

async function evaluateDailyReminder(now = new Date(), deps = wp) {
  const summary = await deps.getStatusSummary(now, { forceMissingCheck: true });
  const { settings, dateStr, hour, badgeCount } = summary;

  if (!settings.reminderEnabled) {
    return { triggered: false, reason: 'disabled', summary };
  }
  if (hour !== settings.reminderHour) {
    return { triggered: false, reason: 'wrong_hour', hour, targetHour: settings.reminderHour };
  }
  if (settings.lastRemindedDate === dateStr) {
    return { triggered: false, reason: 'already_reminded_today', dateStr };
  }
  if (badgeCount <= 0) {
    return { triggered: false, reason: 'nothing_pending_and_logged_today', dateStr };
  }

  await deps.fbPut('pushServerConfig/settings', {
    ...settings,
    lastRemindedDate: dateStr
  });
  const push = await deps.triggerPushAll();
  return { triggered: true, dateStr, badgeCount, push };
}

exports.evaluateDailyReminder = evaluateDailyReminder;

exports.handler = async function () {
  try {
    const result = await evaluateDailyReminder(new Date(), wp);
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ ok: true, ...result })
    };
  } catch (e) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ ok: false, error: String(e.message || e) })
    };
  }
};

exports.config = {
  schedule: '0 * * * *'
};
