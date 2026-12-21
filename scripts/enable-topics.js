import { readConfig } from '../src/config.js';
import { Telegram } from '../src/telegram.js';

const config = readConfig();
if (!config.multi) throw new Error('Set CC_MULTI_SESSION=1 before enabling topics.');
const api = new Telegram(config.token, config.userId);
const settings = { has_topics_enabled: true, allows_users_to_create_topics: true, has_topic_sidebar: true };
await api.call('setMySettings', settings);
const bot = await api.call('getMe', {});
if (!bot.has_topics_enabled || !bot.allows_users_to_create_topics) throw new Error('Check Topics in BotFather.');
console.log('Private topics enabled. Sidebar:', bot.has_topic_sidebar);
