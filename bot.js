
require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const http = require('http');
const express = require('express');

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_CHAT_ID || 0);

if (!TOKEN || !ADMIN_ID) {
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

const services = [
  '⚡ Elektrik', '🚰 Santexnik',
  '🎨 Malyar', '🧱 Kafelchi',
  '🪚 Duradgor', '🔩 Payvandchi',
  '❄️ Konditsioner ustasi', '🧱 G‘isht teruvchi',
  '🏠 Suvoqchi', '🛠 Gipsokarton ustasi',
  '🪵 Laminat ustasi', '🪑 Mebel yig‘uvchi',
  '🪟 Rom o‘rnatuvchi', '🖌 Oboy yopishtiruvchi',
  '🧹 Tozalash xizmati'
];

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
    if (q.from.id !== ADMIN_ID) {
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
      await bot.sendMessage(ADMIN_ID, text, {
        reply_markup: {
          inline_keyboard: [[{
            text: '✓ Bajarildi',
            callback_data: 'done:' + order.id
          }]]
        }
      });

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

app.post(WEBHOOK_PATH, (req, res) => {
  try {
    bot.processUpdate(req.body);
    res.sendStatus(200);
  } catch (error) {
    console.log('Webhook xatosi:', error.message);
    res.sendStatus(500);
  }
});

app.listen(PORT, async () => {
  console.log(`Server ${PORT} portda ishga tushdi`);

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
