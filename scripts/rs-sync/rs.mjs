/**
 * RS.GE ელექტრონული ზედნადების კლიენტი (SOAP 1.1, დამოკიდებულებების გარეშე).
 * მხოლოდ კითხულობს — ზედნადებს არ ადასტურებს, არ უარყოფს და არ ცვლის.
 */
const URL_ = process.env.RS_WAYBILL_URL || 'https://services.rs.ge/WayBillService/WayBillService.asmx';
const NS = 'http://tempuri.org/';
const TIMEOUT_MS = 30_000;

export class RsError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'RsError';
    this.code = code;
  }
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (v) =>
  v
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

/** პირველი <NAME> ტეგის ტექსტი; '' თუ არ არის. */
export function tag(xml, name) {
  const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`).exec(xml);
  return m ? unesc((m[1] ?? '').trim()) : '';
}
/** ყველა <NAME>…</NAME> ბლოკის შიგთავსი. */
export const blocks = (xml, name) =>
  [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]);
const num = (v) => (v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));

/** RS.GE-ის dateTime თბილისის დროით (UTC+4). */
export const rsDate = (d) => new Date(d.getTime() + 4 * 3600_000).toISOString().slice(0, 19);

async function soap(op, params) {
  const body = params.map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
  let res;
  let raw;
  try {
    res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}${op}"` },
      body:
        '<?xml version="1.0" encoding="utf-8"?>' +
        '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">' +
        `<soap:Body><${op} xmlns="${NS}">${body}</${op}></soap:Body></soap:Envelope>`,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    raw = await res.text();
  } catch (e) {
    throw new RsError(`RS.GE მიუწვდომელია (${op}: ${e.name})`);
  }
  if (/<(?:\w+:)?Fault>/.test(raw)) throw new RsError(`RS.GE-მ დააბრუნა შეცდომა (${op})`);
  const m = new RegExp(`<${op}Response[^>]*?(?:/>|>([\\s\\S]*)</${op}Response>)`).exec(raw);
  if (res.status !== 200 || !m) throw new RsError(`RS.GE-მ დააბრუნა მოულოდნელი პასუხი (${op}, HTTP ${res.status})`);
  const inner = m[1] ?? '';
  // შეცდომა HTTP 200-ით მოდის: უარყოფითი კოდი პირდაპირ ან <RESULT><STATUS>-ში.
  const bare = tag(inner, `${op}Result`);
  const code = /^-\d+$/.test(bare) ? Number(bare) : Number(tag(tag(inner, 'RESULT') ? blocks(inner, 'RESULT')[0] : '', 'STATUS') || 0);
  if (code < 0) throw new RsError(`RS.GE-მ დააბრუნა შეცდომის კოდი ${code} (${op})`, code);
  return inner;
}

/** ხელმისაწვდომობის შემოწმება — ავტორიზაცია არ სჭირდება. */
export const ping = async () => tag(await soap('what_is_my_ip', []), 'what_is_my_ipResult') !== '';

export function createClient(su, sp) {
  const auth = [['su', su], ['sp', sp]];
  return {
    async check() {
      return tag(await soap('chek_service_user', auth), 'chek_service_userResult') === 'true';
    },

    /** შესყიდვის ზედნადებები შექმნის თარიღით (მაქს. 72 საათი ერთ მოთხოვნაზე). */
    async listBuyer(from, to) {
      // ცარიელ თარიღებს RS.GE არ იღებს — გამოუყენებელ თარიღის ველებს საერთოდ არ ვგზავნით.
      const inner = await soap('get_buyer_waybills', [
        ...auth,
        ['itypes', ''], ['seller_tin', ''], ['statuses', ''], ['car_number', ''],
        ['create_date_s', rsDate(from)], ['create_date_e', rsDate(to)],
        ['driver_tin', ''], ['waybill_number', ''], ['s_user_ids', ''], ['comment', ''],
      ]);
      if (!/<WAYBILL_LIST[\s/>]/.test(inner)) throw new RsError('RS.GE-მ სია მოულოდნელი ფორმატით დააბრუნა');
      return blocks(inner, 'WAYBILL').map(parseHead);
    },

    async get(id) {
      const inner = await soap('get_waybill', [...auth, ['waybill_id', id]]);
      if (!/<WAYBILL[\s>]/.test(inner)) throw new RsError('RS.GE-მ ზედნადები ვერ დააბრუნა');
      return parseDetail(inner);
    },

    async unitNames() {
      const inner = await soap('get_waybill_units', auth);
      return new Map(blocks(inner, 'WAYBILL_UNIT').map((b) => [num(tag(b, 'ID')), tag(b, 'NAME')]));
    },

    async isVatPayer(tin) {
      return tag(await soap('is_vat_payer_tin', [...auth, ['tin', tin]]), 'is_vat_payer_tinResult') === 'true';
    },

    /** ზედნადების ბეჭდური PDF; null თუ RS.GE არ აბრუნებს. */
    async pdf(id) {
      const b64 = tag(await soap('get_print_pdf', [...auth, ['waybill_id', id]]), 'get_print_pdfResult');
      const bytes = Buffer.from(b64, 'base64');
      return bytes.subarray(0, 5).toString('latin1') === '%PDF-' ? bytes : null;
    },
  };
}

export function parseHead(xml) {
  return {
    id: num(tag(xml, 'ID')),
    type: num(tag(xml, 'TYPE')),
    status: num(tag(xml, 'STATUS')),
    confirmed: num(tag(xml, 'IS_CONFIRMED')),
    number: tag(xml, 'WAYBILL_NUMBER'),
    sellerTin: tag(xml, 'SELLER_TIN'),
    sellerName: tag(xml, 'SELLER_NAME'),
    sellerSt: num(tag(xml, 'SELLER_ST')),
    amount: num(tag(xml, 'FULL_AMOUNT')),
    date: (tag(xml, 'BEGIN_DATE') || tag(xml, 'ACTIVATE_DATE') || tag(xml, 'CREATE_DATE')).slice(0, 10),
    startAddress: tag(xml, 'START_ADDRESS'),
    endAddress: tag(xml, 'END_ADDRESS'),
    carNumber: tag(xml, 'CAR_NUMBER'),
  };
}

export function parseDetail(xml) {
  // შიდა სიებს საკუთარი ID/STATUS აქვთ — სათაურის წაკითხვამდე ვჭრით.
  const head = xml.replace(/<(GOODS_LIST|SUB_WAYBILLS|WOOD_DOCS_LIST)>[\s\S]*?<\/\1>/g, '');
  return {
    ...parseHead(head),
    goods: blocks(xml, 'GOODS')
      .filter((g) => tag(g, 'STATUS') !== '-1') // კორექტირებით წაშლილი სტრიქონი
      .map((g) => ({
        name: tag(g, 'W_NAME'),
        unitId: num(tag(g, 'UNIT_ID')),
        unitTxt: tag(g, 'UNIT_TXT'),
        quantity: num(tag(g, 'QUANTITY')),
        price: num(tag(g, 'PRICE')),
        amount: num(tag(g, 'AMOUNT')),
        vatType: num(tag(g, 'VAT_TYPE')),
      })),
  };
}
