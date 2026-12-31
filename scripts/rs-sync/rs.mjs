/**
 * RS.GE ელექტრონული ზედნადებისა და ანგარიშ-ფაქტურის კლიენტი (SOAP 1.1, დამოკიდებულებების გარეშე).
 * მხოლოდ კითხულობს — დოკუმენტს არ ადასტურებს, არ უარყოფს და არ ცვლის.
 */
const URL_ = process.env.RS_WAYBILL_URL || 'https://services.rs.ge/WayBillService/WayBillService.asmx';
const INVOICE_URL = process.env.RS_INVOICE_URL || 'https://www.revenue.mof.ge/ntosservice/ntosservice.asmx';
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

async function soap(op, params, url = URL_) {
  const body = params.map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
  let res;
  let raw;
  try {
    res = await fetch(url, {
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
export const ping = async () => {
  await Promise.all([soap('what_is_my_ip', []), soap('what_is_my_ip', [], INVOICE_URL)]);
};

/** DataSet პასუხის სტრიქონები ({ველი: მნიშვნელობა}, ველები პატარა ასოებით). */
export const rows = (xml) =>
  [...xml.matchAll(/<(\w+)\s[^>]*diffgr:id="[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) =>
    Object.fromEntries([...m[2].matchAll(/<(\w+)(?:\s[^>]*)?>([^<]*)<\/\1>/g)].map((f) => [f[1].toLowerCase(), unesc(f[2].trim())])),
  );

export function createClient(su, sp) {
  const auth = [['su', su], ['sp', sp]];
  return {
    async check() {
      return tag(await soap('chek_service_user', auth), 'chek_service_userResult') === 'true';
    },

    /**
     * RS.GE ყველა უარზე ერთსა და იმავე კოდს აბრუნებს, ამიტომ მიზეზს თვითონ ვადგენთ.
     * პასუხში არც სახელი და არც პაროლი არ უნდა მოხვდეს.
     */
    async explainRejection() {
      // ხშირი შეცდომა: სერვის-მომხმარებლის ნაცვლად პორტალის (eservices) მომხმარებელი.
      const own = await soap('get_service_users', [['user_name', su], ['user_password', sp]])
        .then((x) => blocks(x, 'ServiceUser').length)
        .catch(() => 0);
      if (own) return `ეს rs.ge-ს პორტალის მომხმარებელია და არა სერვის-მომხმარებელი. ანგარიშზე უკვე არსებობს სერვის-მომხმარებელი (${own}) — გამოიყენეთ მისი სახელი და პაროლი`;
      if (!/^[^:]+:\d{9,11}$/.test(su)) return 'სახელის ფორმატი სავარაუდოდ არასწორია: უნდა იყოს სახელი:საიდენტიფიკაციო_კოდი';
      return 'სახელის ფორმატი სწორია, ამიტომ მიზეზი პაროლი, სახელში შეცდომა ან IP შეზღუდვაა';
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

    /** ანგარიშ-ფაქტურების სერვისი იმავე სერვის-მომხმარებლით. */
    async invoices() {
      const call = (op, params) => soap(op, params, INVOICE_URL);
      const login = await call('chek', [...auth, ['user_id', 0]]);
      if (tag(login, 'chekResult') !== 'true') throw new RsError('სერვის-მომხმარებელს ანგარიშ-ფაქტურებზე წვდომა არ აქვს');
      const user = ['user_id', tag(login, 'user_id')];
      const unId = tag(await call('get_un_id_from_user_id', [user, ...auth]), 'get_un_id_from_user_idResult');
      const sellers = new Map();
      return {
        /** მიღებული ფაქტურები რეგისტრაციის თარიღით. */
        async list(from, to) {
          const inner = await call('get_buyer_invoices', [
            user, ['un_id', unId], ['s_dt', rsDate(from)], ['e_dt', rsDate(to)],
            ['op_s_dt', '2015-01-01T00:00:00'], ['op_e_dt', rsDate(new Date(to.getTime() + 366 * 86_400_000))],
            ['invoice_no', ''], ['sa_ident_no', ''], ['desc', ''], ['doc_mos_nom', ''], ...auth,
          ]);
          return rows(inner).filter((r) => num(r.id ?? '') > 0).map((r) => ({
            id: num(r.id), status: num(r.status ?? ''), correctedId: num(r.k_id ?? ''),
            number: [r.f_series, r.f_number].filter(Boolean).join(' '),
            sellerUnId: r.seller_un_id || '', date: (r.operation_dt || r.reg_dt || '').slice(0, 10),
          }));
        },
        async seller(id) {
          if (!sellers.has(id)) {
            const inner = await call('get_tin_from_un_id', [user, ['un_id', id], ...auth]);
            sellers.set(id, { tin: tag(inner, 'get_tin_from_un_idResult'), name: tag(inner, 'name') });
          }
          return sellers.get(id);
        },
        async goods(id) {
          return rows(await call('get_invoice_desc', [user, ['invois_id', id], ...auth])).map((r) => ({
            name: r.goods || '', unit: r.g_unit || '', quantity: num(r.g_number ?? ''), amount: num(r.full_amount ?? ''), vat: num(r.drg_amount ?? ''),
          }));
        },
        async waybillNumbers(id) {
          return rows(await call('get_ntos_invoices_inv_nos', [user, ['invois_id', id], ...auth])).map((r) => r.overhead_no || '').filter(Boolean);
        },
      };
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
