// node test/run.js
const assert = require('assert');
const crypto = require('crypto');
const { run, execute, createSandbox, readSection } = require('./sandbox');

const hash = (v, encoding = 'hex') => crypto.createHash('sha256').update(v).digest(encoding);
const DESTINATION = { operatingAccountId: '123-456-7890', loginAccountId: '', productDestinationId: '987654321' };
const ON = {
  eventType: 'conversion', authFlow: 'wascer', destinationsList: [DESTINATION], conversionEventMode: 'single', eventSource: 'WEB',
  autoMapConversionInformation: true, autoMapUserData: true, autoMapAdIdentifiersClickIds: true, autoMapCartData: true,
  autoMapEventDeviceInfo: true, logType: 'debug', bigQueryLogType: 'no', adStorageConsent: 'optional'
};
const set = (more) => Object.assign({}, ON, more);
const SALE = {
  event_name: 'purchase', transaction_id: 1001, currency: 'BRL', value: 199.9, gclid: 'Cj0abc',
  user_agent: 'Mozilla/5.0', ip_override: '203.0.113.7', page_location: 'https://www.example.com.br/obrigado',
  items: [{ item_id: 'SKU1', quantity: 2, price: 99.95 }],
  user_data: {
    email_address: ' Ana.Silva@Gmail.com ', phone_number: '+55 (11) 99999-9999',
    address: { first_name: 'Ana', last_name: 'Silva', postal_code: '01000-000', country: 'BR' }
  }
};
const first = (r) => r.body.events[0];
const refused = (r) => { assert.deepStrictEqual([r.sent.length, r.success, r.failure], [0, 0, 1]); };

const tests = {
  'compra completa no formato da Data Manager API': () => {
    const r = run(ON, SALE);
    assert.deepStrictEqual(r.body, {
      destinations: [{
        reference: '987654321', productDestinationId: '987654321',
        operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '1234567890' }
      }],
      events: [{
        eventSource: 'WEB', transactionId: '1001', eventTimestamp: '2025-06-15T15:06:40+00:00', currency: 'BRL', conversionValue: 199.9,
        userData: { userIdentifiers: [
          { emailAddress: hash('anasilva@gmail.com') }, { phoneNumber: hash('+5511999999999') },
          { address: { givenName: hash('ana'), familyName: hash('silva'), regionCode: 'BR', postalCode: '01000-000' } }
        ] },
        adIdentifiers: { gclid: 'Cj0abc' },
        eventDeviceInfo: { userAgent: 'Mozilla/5.0', ipAddress: '203.0.113.7' },
        cartData: { items: [{ merchantProductId: 'SKU1', itemId: 'SKU1', quantity: '2', unitPrice: 99.95 }] }
      }],
      encoding: 'HEX', validateOnly: false
    });
    assert.deepStrictEqual([r.success, r.failure], [1, 0]);
  },
  'pela Wascer vai com a conta, o container e o destino no cabeçalho': () => {
    const { url, options } = run(ON, SALE, { headers: { 'x-container-identifier': 'abc123' } }).sent[0];
    assert.strictEqual(url, 'https://api.wascer.com/google-conversions/events');
    assert.deepStrictEqual(options.headers, {
      'Content-Type': 'application/json', 'x-user-id': 'conta', 'x-destination-account-id': '1234567890', 'x-container-identifier': 'abc123'
    });
    assert(!('x-container-identifier' in run(ON, SALE).sent[0].options.headers));
  },
  'com conta de serviço vai direto ao Google': () => {
    const { url, options } = run(set({ authFlow: 'own', xGoogUserProject: 'projeto' }), SALE).sent[0];
    assert.strictEqual(url, 'https://datamanager.googleapis.com/v1/events:ingest');
    assert.deepStrictEqual(options.authorization, { auth: 'https://www.googleapis.com/auth/datamanager' });
    assert.deepStrictEqual(options.headers, { 'Content-Type': 'application/json', 'x-goog-user-project': 'projeto' });
  },
  'vários destinos, com e sem conta gerenciadora': () => {
    const r = run(set({ destinationsList: [DESTINATION, { operatingAccountId: '111', loginAccountId: '222-333', productDestinationId: 'conversions/444' }] }), SALE);
    assert.deepStrictEqual(r.body.destinations[1], {
      reference: '444', productDestinationId: '444',
      operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '111' }, loginAccount: { accountType: 'GOOGLE_ADS', accountId: '222333' }
    });
  },
  'campo preenchido na tag ganha do evento': () => {
    const e = first(run(set({ transactionId: 'X', conversionValue: '10.5', currency: 'USD', adIdentifiersGclid: 'g', userDataEmailAddresses: ['a@example.com', 'b@example.com'] }), SALE));
    assert.deepStrictEqual([e.transactionId, e.conversionValue, e.currency, e.adIdentifiers.gclid], ['X', 10.5, 'USD', 'g']);
    assert.deepStrictEqual(e.userData.userIdentifiers.slice(0, 2), [{ emailAddress: hash('a@example.com') }, { emailAddress: hash('b@example.com') }]);
  },
  'sem o preenchimento automático só vai o que foi escrito': () => {
    const e = first(run(set({ autoMapConversionInformation: false, autoMapUserData: false, autoMapAdIdentifiersClickIds: false, autoMapCartData: false, autoMapEventDeviceInfo: false, adIdentifiersGbraid: 'b' }), SALE));
    assert.deepStrictEqual(e, { eventSource: 'WEB', eventTimestamp: '2025-06-15T15:06:40+00:00', adIdentifiers: { gbraid: 'b' } });
  },
  'valor zero é mantido e a falta dele soma os itens': () => {
    assert.strictEqual(first(run(ON, { ...SALE, value: 0 })).conversionValue, 0);
    assert.strictEqual(first(run(ON, { ...SALE, value: undefined, items: [{ price: '10.1', quantity: 3 }, { price: 5 }, null, { item_id: 'x' }] })).conversionValue, 35.3);
    assert(!('conversionValue' in first(run(ON, { ...SALE, value: 'abc' }))));
  },
  'item nulo não derruba o carrinho e a chave do ID pode mudar': () => {
    const r = run(set({ itemIdKey: 'feed_id' }), { ...SALE, items: [null, { feed_id: 7, item_id: 'n', quantity: 1, price: 0 }] });
    assert.deepStrictEqual(first(r).cartData.items, [{ merchantProductId: '7', itemId: '7', quantity: '1', unitPrice: 0 }]);
  },
  'itens escritos na tag substituem os do evento': () => {
    const r = run(set({ cartDataItems: [{ merchantProductId: 'M', itemId: 'I', quantity: 1, unitPrice: '3' }], cartDataMerchantId: 55 }), SALE);
    assert.deepStrictEqual(first(r).cartData, { merchantId: '55', items: [{ merchantProductId: 'M', itemId: 'I', quantity: '1', unitPrice: 3 }] });
  },
  'click ID vem da URL e dos cookies do Google': () => {
    const from = (event, cookies) => first(run(ON, { ...SALE, gclid: undefined, ...event }, { cookies })).adIdentifiers;
    assert.deepStrictEqual(from({ page_location: 'https://www.example.com/?gclid=url' }), { gclid: 'url' });
    assert.deepStrictEqual(from({}, { FPGCLAW: '2.1.kCj0srv$i1750000000' }), { gclid: 'Cj0srv' });
    assert.deepStrictEqual(from({}, { _gcl_aw: 'GCL.1750000000.Cj0js', _gcl_ag: '2.1.k0AAgb$i1750000000', _gcl_gb: 'GCL.1750000000.wb' }), { gclid: 'Cj0js', gbraid: '0AAgb', wbraid: 'wb' });
    assert.strictEqual(from({}, { _gcl_aw: 'lixo' }), undefined);
  },
  'dado que já chega com hash passa igual, em hex e em base64': () => {
    const hex = run(ON, { ...SALE, user_data: { sha256_email_address: hash('a@example.com').toUpperCase(), phone: '+5511999999999' } });
    assert.deepStrictEqual([hex.body.encoding, first(hex).userData.userIdentifiers], ['HEX', [{ emailAddress: hash('a@example.com') }, { phoneNumber: hash('+5511999999999') }]]);
    const b64 = run(ON, { ...SALE, user_data: { sha256_email_address: hash('a@example.com', 'base64'), phone: '+5511999999999' } });
    assert.deepStrictEqual([b64.body.encoding, first(b64).userData.userIdentifiers], ['BASE64', [{ emailAddress: hash('a@example.com', 'base64') }, { phoneNumber: hash('+5511999999999', 'base64') }]]);
  },
  'telefone sem o país ganha 55 só com a opção ligada': () => {
    const phone = (more, value) => first(run(set(more), { ...SALE, user_data: { phone: value } })).userData.userIdentifiers[0].phoneNumber;
    assert.strictEqual(phone({ addBrazilCode: true }, '(55) 99999-9999'), hash('+5555999999999'));
    assert.strictEqual(phone({ addBrazilCode: true }, '5511999999999'), hash('+5511999999999'));
    assert.strictEqual(phone({ addBrazilCode: true }, '+1 415 555 2671'), hash('+14155552671'));
    assert.strictEqual(phone({}, '11999999999'), hash('+11999999999'));
  },
  'endereço incompleto fica de fora': () => {
    const r = run(ON, { ...SALE, user_data: { email: 'a@example.com', address: { first_name: 'Ana', country: 'BR' } } });
    assert.strictEqual(first(r).userData.userIdentifiers.length, 1);
    const typed = run(set({ addUserDataAddress: true, userDataAddressGivenName: 'Bia', userDataAddressFamilyName: 'Lima', userDataAddressRegion: 'BR', userDataAddressPostalCode: 1000 }), { gclid: 'a' });
    assert.deepStrictEqual(first(typed).userData.userIdentifiers, [{ address: { givenName: hash('bia'), familyName: hash('lima'), regionCode: 'BR', postalCode: '1000' } }]);
  },
  'data em segundos, milissegundos e texto, com virada de ano e bissexto': () => {
    const when = (v) => first(run(set({ eventTimestamp: v }), SALE)).eventTimestamp;
    for (const iso of ['2024-02-29T00:00:00', '2024-12-31T23:59:59', '2025-01-01T00:00:00', '2026-03-01T00:00:00', '2100-02-28T12:30:15']) {
      const ms = Date.parse(iso + 'Z');
      assert.deepStrictEqual([when(ms), when(String(ms / 1000))], [iso + '+00:00', iso + '+00:00']);
    }
    assert.strictEqual(when('2026-01-31T10:00:00-03:00'), '2026-01-31T10:00:00-03:00');
    refused(run(set({ eventTimestamp: '31/01/2026' }), SALE));
  },
  'consentimento sai no formato que a API aceita': () => {
    const consent = (a, b) => run(set({ adUserData: a, adPersonalization: b }), SALE).body.consent;
    assert.deepStrictEqual(consent('granted', 'DENIED'), { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' });
    assert.deepStrictEqual(consent(true, 'CONSENT_STATUS_UNSPECIFIED'), { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_STATUS_UNSPECIFIED' });
    assert.strictEqual(consent(undefined, 'talvez'), undefined);
  },
  'consentimento obrigatório segura a tag': () => {
    const c = set({ adStorageConsent: 'required' });
    const sent = (event) => run(c, { ...SALE, ...event }).sent.length;
    assert.deepStrictEqual([sent({}), sent({ 'x-ga-gcs': 'G101' }), sent({ 'x-ga-gcs': 'G110' }), sent({ consent_state: { ad_storage: true } }), sent({ consent_state: {} })], [0, 0, 1, 1, 0]);
  },
  'sem dado para casar a conversão nada é enviado e o motivo vai para o log': () => {
    const r = run(ON, { value: 1 }, { preview: true });
    refused(r);
    assert.match(r.logs[0].Reason, /click ID/);
    assert.strictEqual(run(ON, { value: 1, ip_override: '203.0.113.7' }).sent.length, 1);
    refused(run(set({ destinationsList: [] }), SALE));
    refused(run(set({ destinationsList: [{ operatingAccountId: 'x', productDestinationId: '1' }] }), SALE));
    refused(run(set({ destinationsList: Array(11).fill(DESTINATION) }), SALE));
  },
  'lista de eventos vai com hash e lista ruim é recusada': () => {
    const many = (list) => run(set({ conversionEventMode: 'multiple', conversionEvents: list }), {});
    const r = many([{ transactionId: '1', userData: { userIdentifiers: [{ emailAddress: 'a@example.com' }] } }, { transactionId: '2', adIdentifiers: { gclid: 'g' } }]);
    assert.deepStrictEqual([r.body.events.length, first(r).userData.userIdentifiers[0].emailAddress, r.body.encoding], [2, hash('a@example.com'), 'HEX']);
    for (const bad of [undefined, [], 'texto', [null], [{ transactionId: '1' }], [{ userData: { userIdentifiers: [null] } }]]) refused(many(bad));
  },
  'recusa e queda da API marcam falha, e o modo sem espera não': () => {
    const end = (more, answer) => { const r = run(set(more), SALE, { answer }); return [r.success, r.failure]; };
    assert.deepStrictEqual(end({}, { statusCode: 400 }), [0, 1]);
    assert.deepStrictEqual(end({}, 'timeout'), [0, 1]);
    assert.deepStrictEqual(end({ useOptimisticScenario: true }, { statusCode: 400 }), [1, 0]);
    assert.deepStrictEqual(end({ useOptimisticScenario: true }, 'timeout'), [1, 0]);
  },
  'teste sem gravar, variáveis personalizadas, tipo de cliente e campo experimental': () => {
    const r = run(set({
      validateOnly: true, userPropertiesCustomerType: 'NEW', userPropertiesCustomerValueBucket: 'HIGH',
      customVariablesList: [{ name: '5', value: 'loja', destinationReferences: '987654321' }, { name: '6', value: '' }],
      experimentalFieldsList: [{ name: 'campo', value: 1 }]
    }), SALE);
    const e = first(r);
    assert.strictEqual(r.body.validateOnly, true);
    assert.deepStrictEqual(e.userProperties, { customerType: 'NEW', customerValueBucket: 'HIGH' });
    assert.deepStrictEqual(e.customVariables, [{ variable: '5', value: 'loja', destinationReferences: ['987654321'] }]);
    assert.deepStrictEqual(e.experimentalFields, [{ field: 'campo', value: '1' }]);
  },
  'page view guarda o clique e a conversão usa depois': () => {
    const c = { eventType: 'pageview', cookieDomain: 'auto', cookieExpiration: 30, cookieHttpOnly: true, cookieSameSite: 'lax' };
    const page = 'https://www.example.com.br/?gad_source=1&gclid=abc';
    const saved = run(c, { page_location: page, user_agent: 'UA' }).cookies._dm_session_attributes;
    assert.deepStrictEqual(JSON.parse(Buffer.from(saved.value, 'base64url')), {
      gad_source: '1', session_start_time_usec: '1750000000000000', landing_page_url: page, landing_page_user_agent: 'UA'
    });
    assert.deepStrictEqual(saved.options, { domain: 'example.com.br', path: '/', samesite: 'lax', secure: true, httpOnly: true, 'max-age': 2592000 });
    const later = run(set({ autoMapAdIdentifiersSessionAttributes: true }), { value: 1 }, { cookies: { _dm_session_attributes: saved.value } });
    assert.deepStrictEqual(first(later).adIdentifiers, { sessionAttributes: saved.value });
    assert.deepStrictEqual(run(c, { page_location: 'https://www.example.com.br/' }).cookies, {});
  },
  'cookie de sessão longo perde o opcional e, se não couber, falha': () => {
    const c = { eventType: 'pageview' };
    const page = 'https://www.example.com/?gclid=a';
    const cut = run(c, { page_location: page, page_referrer: 'https://x.com/' + 'a'.repeat(4000), user_agent: 'UA' });
    const saved = JSON.parse(Buffer.from(cut.cookies._dm_session_attributes.value, 'base64url'));
    assert.deepStrictEqual([saved.landing_page_referrer, saved.landing_page_user_agent], [undefined, 'UA']);
    refused(run(c, { page_location: page + 'a'.repeat(5000) }));
  },
  'log no console só na prévia e BigQuery com o corpo em texto': () => {
    assert.strictEqual(run(ON, SALE).logs.length, 0);
    assert.deepStrictEqual(run(ON, SALE, { preview: true }).logs.map((l) => l.Type), ['Request', 'Response']);
    assert.strictEqual(run(set({ logType: 'no' }), SALE, { preview: true }).logs.length, 0);
    const { rows } = run(set({ bigQueryLogType: 'always', logBigQueryDatasetId: 'd', logBigQueryTableId: 't' }), SALE);
    assert.deepStrictEqual([rows.length, rows[0].table.tableId, typeof rows[0].rows[0].request_body, rows[1].rows[0].response_status_code], [2, 't', 'string', 200]);
  },
  'Gmail perde os pontos e o que vem depois do mais, os outros não': () => {
    const email = (v) => first(run(ON, { user_data: { email: v } })).userData.userIdentifiers[0].emailAddress;
    assert.strictEqual(email('Ana.Silva+loja@googlemail.com'), hash('anasilva@googlemail.com'));
    assert.strictEqual(email('Ana.Silva+Loja@Example.com '), hash('ana.silva+loja@example.com'));
  },
  'carrinho sem item não vai, porque o Google recusa': () => {
    const c = set({ cartDataMerchantId: '55', cartDataCouponCodes: 'NATAL' });
    assert.strictEqual(first(run(c, { ...SALE, items: [{ item_name: 'sem id' }] })).cartData, undefined);
    assert.deepStrictEqual(first(run(c, { ...SALE, items: undefined, ecommerce: { items: [{ item_id: 'E' }] } })).cartData,
      { merchantId: '55', couponCodes: ['NATAL'], items: [{ merchantProductId: 'E', itemId: 'E', quantity: '1' }] });
  },
  'outras chaves do item vão como parâmetro, e na loja física também como variável': () => {
    const item = { item_id: 'A', price: 1, quantity: 1, item_brand: 'Marca', index: 0, vazio: '', lista: [1] };
    const more = [{ parameterName: 'item_brand', value: 'Marca' }, { parameterName: 'index', value: '0' }];
    const web = first(run(set({ addAdditionalItemParameters: true }), { ...SALE, items: [item] })).cartData.items[0];
    assert.deepStrictEqual([web.additionalItemParameters, web.customVariables], [more, undefined]);
    const store = first(run(set({ addAdditionalItemParameters: true, eventSource: 'IN_STORE', eventLocationList: [{ name: 'storeId', value: 'L1' }] }), { ...SALE, items: [item] })).cartData.items[0];
    assert.deepStrictEqual(store.customVariables, [{ variable: 'item_brand', value: 'Marca' }, { variable: 'index', value: '0' }]);
  },
  'venda de loja física exige loja, pedido, valor, moeda e cliente': () => {
    const c = set({ eventSource: 'IN_STORE', eventLocationList: [{ name: 'storeId', value: 'L1' }, { name: 'regionCode', value: 'BR' }] });
    assert.deepStrictEqual(first(run(c, SALE)).eventLocation, { storeId: 'L1', regionCode: 'BR' });
    refused(run(set({ eventSource: 'IN_STORE' }), SALE));
    refused(run(c, { ...SALE, currency: undefined }));
    refused(run(c, { ...SALE, user_data: undefined }));
  },
  'ligação vai com o início e exige o telefone': () => {
    const c = set({ callStartTimestamp: '1749999000', eventSource: 'PHONE' });
    assert.deepStrictEqual(first(run(c, SALE)).callInfo, { startTimestamp: '2025-06-15T14:50:00+00:00' });
    refused(run(c, { ...SALE, user_data: { email: 'a@example.com' } }));
  },
  'Google Analytics com conta de serviço': () => {
    const to = [{ product: 'GOOGLE_ANALYTICS_PROPERTY', operatingAccountId: '123', loginAccountId: '9', productDestinationId: ' G-ABC123 ' }];
    const c = set({ authFlow: 'own', destinationsList: to, additionalEventParametersList: [{ name: 'tax', value: 5 }], userPropertiesList: [{ name: 'plano', value: 'ouro' }] });
    const sale = { ...SALE, client_id: '1.2', user_data: { address: { ...SALE.user_data.address, city: 'São Paulo', region: 'SP', street: 'Rua A, 10' } } };
    const r = run(c, sale);
    assert.deepStrictEqual(r.body.destinations, [{ reference: 'G-ABC123', productDestinationId: 'G-ABC123', operatingAccount: { accountType: 'GOOGLE_ANALYTICS_PROPERTY', accountId: '123' } }]);
    const e = first(r);
    assert.deepStrictEqual([e.eventName, e.clientId, e.additionalEventParameters, e.userProperties],
      ['purchase', '1.2', [{ value: '5', parameterName: 'tax' }], { additionalUserProperties: [{ value: 'ouro', propertyName: 'plano' }] }]);
    const { administrativeArea, city, addressLine } = e.userData.userIdentifiers[0].address;
    assert.deepStrictEqual([administrativeArea, city, addressLine], ['sp', 'são paulo', hash('rua a 10')]);
    refused(run(c, { ...SALE, gclid: undefined }));
    refused(run(Object.assign({}, c, { eventSource: 'PHONE' }), sale));
    refused(run(Object.assign({}, c, { eventSource: 'APP' }), sale));
    assert.strictEqual(first(run(Object.assign({}, c, { eventSource: 'APP', analyticsFieldsList: [{ name: 'appInstanceId', value: 'app' }] }), sale)).appInstanceId, 'app');
    refused(run(Object.assign({}, c, { authFlow: 'wascer' }), sale));
  },
  'Floodlight com conta de serviço não aceita só os dados do cliente': () => {
    const c = set({ authFlow: 'own', destinationsList: [{ product: 'FLOODLIGHT_CONFIG', operatingAccountId: '5', productDestinationId: '7' }], conversionCount: '2' });
    refused(run(c, { ...SALE, gclid: undefined }));
    const e = first(run(c, { ...SALE, gclid: undefined }, { cookies: { _gcl_dc: 'GCL.1750000000.dc' } }));
    assert.deepStrictEqual([e.adIdentifiers, e.conversionCount], [{ dclid: 'dc' }, 2]);
    const id = { encryptedId: 'x', entityId: '1', entityType: 'CAMPAIGN_MANAGER_ACCOUNT', source: 'AD_SERVING' };
    assert.deepStrictEqual(first(run(Object.assign({}, c, { adIdentifiersEncryptedUserId: [id, 'lixo'] }), { value: 1 })).adIdentifiers, { encryptedUserIds: [id] });
  },
  'lead, aparelho e tela': () => {
    const e = first(run(set({ adIdentifiersLeadId: 77, eventDeviceInfoList: [{ name: 'brand', value: 'X' }, { name: 'screenHeight', value: '900' }] }), { value: 1, screen_resolution: '1440x800' }));
    assert.deepStrictEqual([e.adIdentifiers, e.eventDeviceInfo], [{ leadId: '77' }, { screenWidth: 1440, screenHeight: 900, brand: 'X' }]);
    assert.strictEqual(first(run(ON, { gclid: 'a', screen_resolution: 'nada' })).eventDeviceInfo, undefined);
  },
  'pedido com a variável quebrada é recusado': () => {
    refused(run(ON, { ...SALE, transaction_id: 'undefined' }));
  },
  'dado criptografado passa como chegou, com a chave': () => {
    const r = run(set({ enableUserDataEncryption: true, userDataEncoding: 'BASE64', gcpWrappedKeyWipProvider: 'w', gcpWrappedKeyKekUri: 'k', gcpWrappedKeyEncryptedDek: 'd' }), { gclid: 'g', user_data: { email: 'cifrado==' } });
    assert.deepStrictEqual([first(r).userData.userIdentifiers, r.body.encoding], [[{ emailAddress: 'cifrado==' }], 'BASE64']);
    assert.deepStrictEqual(r.body.encryptionInfo, { gcpWrappedKeyInfo: { keyType: 'XCHACHA20_POLY1305', wipProvider: 'w', kekUri: 'k', encryptedDek: 'd' } });
  },
  'prévia do GTM não envia conversão': () => {
    assert.strictEqual(run(ON, { ...SALE, page_location: 'https://gtm-msr.appspot.com/render2?id=1' }).sent.length, 0);
  }
};

// Roda também os cenários do bloco ___TESTS___, os mesmos do editor do GTM.
const [scenarios, setup] = readSection('TESTS').split(/^setup: \|-$/m);
const dedent = (text) => text.replace(/^ {2,4}/gm, '');
scenarios.split(/^- name: /m).slice(1).forEach((block) => {
  const name = block.split('\n')[0];
  tests['GTM: ' + name] = () => {
    const { api, out } = createSandbox();
    const calls = {};
    const mock = (key, value) => { api[key] = typeof value === 'function' ? value : () => value; };
    const spied = () => Object.fromEntries(Object.entries(api).map(([key, fn]) => [key,
      typeof fn === 'function' && key !== 'Object' ? (...a) => { (calls[key] = calls[key] || []).push(a); return fn(...a); } : fn]));
    const assertThat = (v) => ({ isEqualTo: (x) => assert.deepStrictEqual(v, x), isTrue: () => assert.strictEqual(v, true) });
    const count = { gtmOnSuccess: () => out.success, gtmOnFailure: () => out.failure };
    const times = (key) => (count[key] ? count[key]() : (calls[key] || []).length);
    const assertApi = (key) => ({
      wasCalled: () => assert(times(key), key + ' não foi chamado'),
      wasNotCalled: () => assert(!times(key), key + ' foi chamado')
    });
    const runCode = (data) => execute(spied(), Object.assign({ gtmOnSuccess: () => { out.success += 1; }, gtmOnFailure: () => { out.failure += 1; } }, data));
    new Function('mock', 'runCode', 'assertThat', 'assertApi', 'require', dedent(setup) + '\n' + dedent(block.split('code: |-')[1]))(
      mock, runCode, assertThat, assertApi, (key) => api[key]);
  };
});

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try { test(); console.log('ok    ' + name); } catch (e) { failed += 1; console.log('FALHA ' + name + '\n      ' + e.message); }
}
console.log(`${Object.keys(tests).length - failed} de ${Object.keys(tests).length}`);
process.exit(failed ? 1 : 0);
