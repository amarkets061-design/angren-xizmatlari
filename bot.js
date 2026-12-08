
require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const http = require('http');
const express = require('express');

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_IDS = (process.env.ADMIN_CHAT_IDS || process.env.ADMIN_CHAT_ID || '').split(',').map(x => Number(x.trim())).filter(x => Number.isSafeInteger(x) && x > 0);
const isAdmin = (id) => ADMIN_IDS.includes(Number(id));

if (!TOKEN || ADMIN_IDS.length === 0) {
  console.log('BOT_TOKEN yoki ADMIN_CHAT_ID sozlanmagan!');
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: false });
const users = {};
const FILE = './orders.json';

let orders = [];

if (fs.existsSync(FILE)) {
  try {
    orders = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    orders = [];
  }
}

function save() {
  fs.writeFileSync(FILE, JSON.stringify(orders, null, 2));
}

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GIST_ID = process.env.GIST_ID;

let servicesData = JSON.parse(fs.readFileSync('./services.json', 'utf8'));
let services = [];
let adminActions = {};

function refreshServices() {
  services = (servicesData.categories || []).flatMap(category =>
    (category.services || []).map(service => service.name)
  );
}

async function loadServicesData() {
  if (!GITHUB_TOKEN || !GIST_ID) throw new Error('GITHUB_TOKEN yoki GIST_ID sozlanmagan!');

  const response = await fetch('https://api.github.com/gists/' + GIST_ID, {
    headers: {
      Authorization: 'Bearer ' + GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  });

  if (!response.ok) throw new Error('Gist yuklanmadi: HTTP ' + response.status);

  const gist = await response.json();
  const content = gist.files?.['services.json']?.content;
  if (!content) throw new Error('Gist ichida services.json topilmadi!');

  const data = JSON.parse(content);
  if (!Array.isArray(data.categories)) throw new Error('Gist ma’lumoti noto‘g‘ri!');

  servicesData = data;
  fs.writeFileSync('./services.json', JSON.stringify(data, null, 2));
  refreshServices();
  console.log('Gist ma’lumotlari yuklandi!');
}

async function saveServicesData(data) {
  const response = await fetch('https://api.github.com/gists/' + GIST_ID, {
    method: 'PATCH',
    headers: {
      Authorization: 'Bearer ' + GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      files: {
        'services.json': { content: JSON.stringify(data, null, 2) }
      }
    })
  });

  if (!response.ok) throw new Error('Gist saqlanmadi: HTTP ' + response.status);

  servicesData = data;
  fs.writeFileSync('./services.json', JSON.stringify(data, null, 2));
  refreshServices();
  console.log('Gist ga saqlandi!');
}

const servicesReady = loadServicesData()
  .then(() => true)
  .catch(error => {
    console.log('Gist xatosi:', error.message);
    return false;
  });

bot.onText(/\/admin/, (msg) => {
  if (!isAdmin(msg.from.id)) {
    return bot.sendMessage(msg.chat.id, '⛔ Bu bo‘lim faqat administrator uchun!');
  }

  bot.sendMessage(msg.chat.id, '🔐 ADMIN PANEL\n\nKerakli bo‘limni tanlang:', {
    reply_markup: {
      inline_keyboard: [
        [{ text: '📂 Kategoriyalar', callback_data: 'adm:categories' }],
        [{ text: '🛠 Xizmatlar', callback_data: 'adm:services' }],
        [{ text: '➕ Kategoriya qo‘shish', callback_data: 'adm:addcat' }],
        [{ text: '➕ Xizmat qo‘shish', callback_data: 'adm:addservice' }]
      ]
    }
  });
});


function menu() {
  const rows = [];
  for (let i = 0; i < services.length; i += 2) {
    rows.push(services.slice(i, i + 2).map((s, j) => ({
      text: s,
      callback_data: 'service:' + (i + j)
    })));
  }
  return { inline_keyboard: rows };
}

bot.onText(/\/start/, (msg) => {
  users[msg.chat.id] = { step: 'service' };

  bot.sendMessage(
    msg.chat.id,
    '🏡 ANGREN XIZMATLARIGA XUSH KELIBSIZ!\n\nUyingiz uchun kerakli xizmatni tanlang:',
    { reply_markup: menu() }
  );
});

bot.on('callback_query', async (q) => {
  const data = q.data || '';
  const chatId = q.message.chat.id;
  if (data.startsWith('adm:')) {
    if (!isAdmin(q.from.id)) {
      return bot.answerCallbackQuery(q.id, { text: 'Faqat administrator!' });
    }

    const db = JSON.parse(JSON.stringify(servicesData));

    if (data === 'adm:categories' || data === 'adm:catlist') {
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, '📂 Kategoriyalar:', {
        reply_markup: {
          inline_keyboard: [
            ...db.categories.map(c => [{ text: c.name, callback_data: 'adm:showcat:' + c.id }]),
            [{ text: '⬅️ Admin panel', callback_data: 'adm:back' }]
          ]
        }
      });
    }

    if (data === 'adm:services' || data === 'adm:servlist') {
      await bot.answerCallbackQuery(q.id);
      const rows = db.categories.flatMap(c =>
        c.services.map(s => [{ text: s.name, callback_data: 'adm:showservice:' + c.id + ':' + s.id }])
      );
      rows.push([{ text: '⬅️ Admin panel', callback_data: 'adm:back' }]);
      return bot.sendMessage(chatId, '🛠 Xizmatlar ro‘yxati:', {
        reply_markup: { inline_keyboard: rows }
      });
    }

    if (data === 'adm:back') {
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, '🔐 ADMIN PANEL', {
        reply_markup: { inline_keyboard: [
          [{ text: '📂 Kategoriyalar', callback_data: 'adm:catlist' }],
          [{ text: '🛠 Xizmatlar', callback_data: 'adm:servlist' }],
          [{ text: '➕ Kategoriya qo‘shish', callback_data: 'adm:addcat' }],
          [{ text: '➕ Xizmat qo‘shish', callback_data: 'adm:addservice' }]
        ]}
      });
    }

    if (data === 'adm:addcat') {
      adminActions[chatId] = { step: 'addcat' };
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Yangi kategoriya nomini yuboring:');
    }

    if (data === 'adm:addservice') {
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Xizmat qaysi kategoriyaga qo‘shilsin?', {
        reply_markup: { inline_keyboard: db.categories.map(c => [
          { text: c.name, callback_data: 'adm:newservice:' + c.id }
        ]) }
      });
    }

    if (data.startsWith('adm:newservice:')) {
      const categoryId = data.split(':')[2];
      if (!db.categories.some(c => c.id === categoryId)) {
        return bot.answerCallbackQuery(q.id, { text: 'Kategoriya topilmadi!' });
      }
      adminActions[chatId] = { step: 'addservice', categoryId };
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Yangi xizmat nomini yuboring:');
    }

    if (data.startsWith('adm:showcat:')) {
      const id = data.split(':')[2];
      const category = db.categories.find(c => c.id === id);
      await bot.answerCallbackQuery(q.id);
      if (!category) return bot.sendMessage(chatId, 'Kategoriya topilmadi.');
      return bot.sendMessage(chatId, category.name + '\nXizmatlar: ' + category.services.length, {
        reply_markup: { inline_keyboard: [
          [{ text: '✏️ Nomini o‘zgartirish', callback_data: 'adm:editcat:' + id }],
          [{ text: '🗑 O‘chirish', callback_data: 'adm:confirmcat:' + id }],
          [{ text: '⬅️ Orqaga', callback_data: 'adm:catlist' }]
        ]}
      });
    }

    if (data.startsWith('adm:showservice:')) {
      const parts = data.split(':');
      const category = db.categories.find(c => c.id === parts[2]);
      const service = category?.services.find(s => s.id === parts[3]);
      await bot.answerCallbackQuery(q.id);
      if (!service) return bot.sendMessage(chatId, 'Xizmat topilmadi.');
      return bot.sendMessage(chatId, '🛠 ' + service.name, {
        reply_markup: { inline_keyboard: [
          [{ text: '✏️ Nomini o‘zgartirish', callback_data: 'adm:editservice:' + parts[2] + ':' + parts[3] }],
          [{ text: '🗑 O‘chirish', callback_data: 'adm:confirmservice:' + parts[2] + ':' + parts[3] }],
          [{ text: '⬅️ Orqaga', callback_data: 'adm:servlist' }]
        ]}
      });
    }

    if (data.startsWith('adm:editcat:')) {
      const id = data.split(':')[2];
      if (!db.categories.some(c => c.id === id)) return bot.answerCallbackQuery(q.id, { text: 'Kategoriya topilmadi!' });
      adminActions[chatId] = { step: 'editcat', id };
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Yangi kategoriya nomini yuboring:');
    }

    if (data.startsWith('adm:editservice:')) {
      const parts = data.split(':');
      const category = db.categories.find(c => c.id === parts[2]);
      if (!category?.services.some(s => s.id === parts[3])) return bot.answerCallbackQuery(q.id, { text: 'Xizmat topilmadi!' });
      adminActions[chatId] = { step: 'editservice', categoryId: parts[2], id: parts[3] };
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Yangi xizmat nomini yuboring:');
    }

    if (data.startsWith('adm:confirmcat:')) {
      const id = data.split(':')[2];
      const category = db.categories.find(c => c.id === id);
      await bot.answerCallbackQuery(q.id);
      if (!category) return bot.sendMessage(chatId, 'Kategoriya topilmadi.');
      return bot.sendMessage(chatId, '⚠️ ' + category.name + ' va uning barcha xizmatlarini o‘chirasizmi?', {
        reply_markup: { inline_keyboard: [[
          { text: '✅ Ha, o‘chir', callback_data: 'adm:delcat:' + id },
          { text: '❌ Bekor qilish', callback_data: 'adm:catlist' }
        ]]}
      });
    }

    if (data.startsWith('adm:delcat:')) {
      const id = data.split(':')[2];
      const index = db.categories.findIndex(c => c.id === id);
      if (index < 0) return bot.answerCallbackQuery(q.id, { text: 'Kategoriya topilmadi!' });
      db.categories.splice(index, 1);
      await saveServicesData(db);
      await bot.answerCallbackQuery(q.id, { text: 'Kategoriya o‘chirildi!' });
      return bot.sendMessage(chatId, '✅ Kategoriya o‘chirildi.', {
        reply_markup: { inline_keyboard: [[{ text: 'Admin panel', callback_data: 'adm:back' }]] }
      });
    }

    if (data.startsWith('adm:confirmservice:')) {
      const parts = data.split(':');
      await bot.answerCallbackQuery(q.id);
      return bot.sendMessage(chatId, 'Bu xizmatni o‘chirishni tasdiqlaysizmi?', {
        reply_markup: { inline_keyboard: [[
          { text: '✅ Ha, o‘chir', callback_data: 'adm:delservice:' + parts[2] + ':' + parts[3] },
          { text: '❌ Bekor qilish', callback_data: 'adm:servlist' }
        ]]}
      });
    }

    if (data.startsWith('adm:delservice:')) {
      const parts = data.split(':');
      const category = db.categories.find(c => c.id === parts[2]);
      if (!category) return bot.answerCallbackQuery(q.id, { text: 'Kategoriya topilmadi!' });
      const index = category.services.findIndex(s => s.id === parts[3]);
      if (index < 0) return bot.answerCallbackQuery(q.id, { text: 'Xizmat topilmadi!' });
      category.services.splice(index, 1);
      await saveServicesData(db);
      await bot.answerCallbackQuery(q.id, { text: 'Xizmat o‘chirildi!' });
      return bot.sendMessage(chatId, '✅ Xizmat o‘chirildi.', {
        reply_markup: { inline_keyboard: [[{ text: 'Admin panel', callback_data: 'adm:back' }]] }
      });
    }

    return bot.answerCallbackQuery(q.id);
  }


  if (data.startsWith('service:')) {
    const index = Number(data.split(':')[1]);
    if (!services[index]) return;

    users[chatId] = {
      step: 'name',
      service: services[index]
    };

    await bot.answerCallbackQuery(q.id);
    return bot.sendMessage(chatId, '👤 Ismingizni kiriting:');
  }

  if (data.startsWith('done:')) {
    if (!isAdmin(q.from.id)) {
      return bot.answerCallbackQuery(q.id, {
        text: 'Bu tugma faqat administrator uchun!'
      });
    }

    const id = Number(data.split(':')[1]);
    const order = orders.find(o => o.id === id);

    if (!order) {
      return bot.answerCallbackQuery(q.id, {
        text: 'Buyurtma topilmadi!'
      });
    }

    if (order.status === 'Bajarildi') {
      return bot.answerCallbackQuery(q.id, {
        text: 'Bu buyurtma bajarilgan!'
      });
    }

    order.status = 'Bajarildi';
    save();

    await bot.editMessageText(
      q.message.text.replace('⏳ Bajarilmoqda', '✅ Bajarildi'),
      {
        chat_id: q.message.chat.id,
        message_id: q.message.message_id
      }
    );

    return bot.answerCallbackQuery(q.id, {
      text: 'Buyurtma bajarildi!'
    });
  }
});

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;

  if (adminActions[chatId] && isAdmin(msg.from.id) && msg.text) {
    const action = adminActions[chatId];
    const name = msg.text.trim();
    if (name.length < 2 || name.length > 60) {
      return bot.sendMessage(chatId, 'Nom 2 dan 60 tagacha belgidan iborat bo‘lsin. Qayta yuboring:');
    }

    const db = JSON.parse(JSON.stringify(servicesData));

    if (action.step === 'editcat') {
      const category = db.categories.find(c => c.id === action.id);
      if (!category) return bot.sendMessage(chatId, 'Kategoriya topilmadi.');
      category.name = name;
    } else if (action.step === 'editservice') {
      const category = db.categories.find(c => c.id === action.categoryId);
      const service = category?.services.find(s => s.id === action.id);
      if (!service) return bot.sendMessage(chatId, 'Xizmat topilmadi.');
      service.name = name;
    } else if (action.step === 'addcat') {
      db.categories.push({
        id: 'cat_' + Date.now(),
        name,
        services: []
      });
    } else if (action.step === 'addservice') {
      const category = db.categories.find(c => c.id === action.categoryId);
      if (!category) {
        delete adminActions[chatId];
        return bot.sendMessage(chatId, 'Kategoriya topilmadi. Qaytadan urinib ko‘ring.');
      }
      category.services.push({
        id: 'service_' + Date.now(),
        name
      });
    }

    await saveServicesData(db);
    delete adminActions[chatId];
    return bot.sendMessage(chatId, '✅ Saqlandi!', {
      reply_markup: { inline_keyboard: [[
        { text: '🔐 Admin panel', callback_data: 'adm:back' }
      ]]}
    });
  }
  const user = users[chatId];

  if (!user || !user.step) return;
  if (!msg.text && !msg.contact) return;
  if (msg.text && msg.text.startsWith('/')) return;

  if (user.step === 'name') {
    const name = msg.text?.trim();

    if (!name || name.length < 2) {
      return bot.sendMessage(chatId, 'Ismingizni to‘g‘ri kiriting:');
    }

    user.name = name;
    user.step = 'phone';

    return bot.sendMessage(
      chatId,
      '📞 Telefon raqamingizni yuboring:',
      {
        reply_markup: {
          keyboard: [[{
            text: '📱 Telefon raqamni yuborish',
            request_contact: true
          }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      }
    );
  }

  if (user.step === 'phone') {
    const phone = msg.contact?.phone_number || msg.text?.trim();

    if (!phone) {
      return bot.sendMessage(chatId, 'Telefon raqamingizni yuboring:');
    }

    user.phone = phone;
    user.step = 'address';

    return bot.sendMessage(
      chatId,
      '📍 Manzilingizni kiriting:',
      { reply_markup: { remove_keyboard: true } }
    );
  }

  if (user.step === 'address') {
    const address = msg.text?.trim();

    if (!address || address.length < 3) {
      return bot.sendMessage(chatId, 'Manzilingizni to‘liqroq yozing:');
    }

    const order = {
      id: Date.now(),
      service: user.service,
      name: user.name,
      phone: user.phone,
      address,
      status: 'Bajarilmoqda',
      date: new Date().toLocaleString('uz-UZ')
    };

    orders.push(order);
    save();
    delete users[chatId];

    const text =
      '🆕 YANGI BUYURTMA\n\n' +
      '⏳ Bajarilmoqda\n\n' +
      '🔧 Xizmat: ' + order.service + '\n' +
      '👤 Ism: ' + order.name + '\n' +
      '📞 Telefon: ' + order.phone + '\n' +
      '📍 Manzil: ' + order.address + '\n' +
      '🕒 Sana: ' + order.date;

    try {
      const results = await Promise.allSettled(ADMIN_IDS.map(adminId =>
        bot.sendMessage(adminId, text, {
          reply_markup: {
            inline_keyboard: [[{
              text: '✓ Bajarildi',
              callback_data: 'done:' + order.id
            }]]
          }
        })
      ));

      if (results.every(result => result.status === 'rejected')) {
        throw results[0].reason;
      }

      return bot.sendMessage(
        chatId,
        '✅ Buyurtmangiz qabul qilindi!\nTez orada siz bilan bog‘lanamiz.'
      );
    } catch (error) {
      console.log('Yuborishda xato:', error.message);
      return bot.sendMessage(
        chatId,
        'Buyurtmani yuborishda xatolik yuz berdi. Keyinroq urinib ko‘ring.'
      );
    }
  }
});

console.log('ANGREN XIZMATLARI bot ishga tushdi!');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const WEBHOOK_PATH = `/telegram/${TOKEN}`;

app.get('/', (req, res) => {
  res.send('ANGREN XIZMATLARI bot ishlayapti!');
});

app.post(WEBHOOK_PATH, async (req, res) => {
  try {
    const ready = await servicesReady;
    if (!ready) return res.sendStatus(503);
    bot.processUpdate(req.body);
    res.sendStatus(200);
  } catch (error) {
    console.log('Webhook xatosi:', error.message);
    res.sendStatus(500);
  }
});

app.listen(PORT, async () => {
  console.log(`Server ${PORT} portda ishga tushdi`);
  if (!await servicesReady) {
    console.log('Gist ulanmagani uchun webhook o‘rnatilmadi.');
    return;
  }

  if (process.env.RENDER_EXTERNAL_URL) {
    try {
      const webhookUrl = `${process.env.RENDER_EXTERNAL_URL}${WEBHOOK_PATH}`;
      await bot.setWebHook(webhookUrl);
      console.log('Telegram webhook o‘rnatildi');
    } catch (error) {
      console.log('Webhook xatosi:', error.message);
    }
  }
});
