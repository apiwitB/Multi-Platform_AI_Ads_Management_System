// n8n Code node: Split And Validate Proposals
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// One item per proposal. Never trust the AI's numbers: metrics, ids and terms come from the screened candidates / KPI.
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0;
const r2 = (v) => Math.round(num(v) * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('en-US');
const brandTerms = String(cfg.brand_terms ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isBrand = (t) => { const x = String(t ?? '').toLowerCase(); return brandTerms.some((b) => x.includes(b)); };
const maxNeg = num(cfg.max_negatives_per_proposal);
const matchType = String(cfg.negative_match_type || 'EXACT').toUpperCase();
const sharedBudgets = new Set($('Fetch Campaign Metrics').all().flatMap((i) => i.json.results ?? []).filter((r) => num(r.campaignBudget?.referenceCount) > 1).map((r) => r.campaign.campaignBudget));
const out = [];
const usedKeys = new Set();
$input.all().forEach((it, k) => {
  const a = $('Attach Keyword Candidates').itemMatching(k).json;
  const analysis = $('Analysis Agent').itemMatching(k).json.output;
  const { keyword: kw, budget_eligible, ...kpi } = a;
  const c = kw ?? {};
  const o = it.json.output ?? {};
  for (const p of (o.proposals ?? [])) {
    const budget = p.action === 'set_campaign_budget';
    const common = {
      change_type: p.action, valid: false, invalid_reason: '', entity_key: '',
      ad_group_id: '', ad_group_name: '', criterion_id: '', keyword_text: '', match_type: '', is_brand: false, enabled_in_ad_group: 0,
      metrics: { clicks: 0, cost: 0, conversions: 0, impressions: 0 }, negatives: [], negatives_count: 0,
      before_value: budget ? '' : '-', after_value: '', target_label: '',
    };
    let item;
    if (budget) {
      const before = kpi.budget_amount;
      item = {
        campaign_id: kpi.campaign_id, campaign_name: kpi.campaign_name, channel_type: kpi.channel_type, budget_resource: kpi.budget_resource,
        before_amount: before, proposed_amount: Math.round(p.proposed_amount),
        change_pct: before ? Math.round((p.proposed_amount - before) / before * 1000) / 10 : 0,
        reason: p.reason, evidence: p.evidence, expected_impact: p.expected_impact, risk: p.risk, kpi, analysis, ...common,
      };
      item.entity_key = 'budget-' + kpi.campaign_id;
      if (item.proposed_amount > before && String(kpi.cross_check?.budget_pacing ?? '').endsWith('do_not_grow')) item.invalid_reason = 'ห้ามเพิ่มงบ: ' + kpi.cross_check.budget_pacing;
      else if (sharedBudgets.has(kpi.budget_resource)) item.invalid_reason = 'งบนี้ใช้ร่วมหลายแคมเปญ ให้คนปรับเองใน Google Ads';
      else if (!budget_eligible) item.invalid_reason = 'ข้อมูลไม่พอสำหรับปรับงบ';
      else if (!(item.proposed_amount > 0)) item.invalid_reason = 'proposed_amount ต้องมากกว่า 0';
      else if (usedKeys.has(item.entity_key)) item.invalid_reason = 'ซ้ำกับข้อเสนอก่อนหน้า';
      else { usedKeys.add(item.entity_key); item.valid = true; }
      out.push({ json: item, pairedItem: { item: k } });
      continue;
    }
    item = {
      campaign_id: kpi.campaign_id, campaign_name: kpi.campaign_name, channel_type: kpi.channel_type, budget_resource: '',
      before_amount: 0, proposed_amount: 0, change_pct: 0,
      reason: p.reason, evidence: [], expected_impact: p.expected_impact, risk: p.risk, kpi, analysis, ...common,
    };
    const ai = Array.isArray(p.evidence) ? p.evidence : [];
    if (p.action === 'pause_keyword' || p.action === 'add_negative_keywords' || p.action === 'set_keyword_bid') {
      if ($runIndex > 0) {
        item.invalid_reason = 'รอบแก้ไขรับเฉพาะข้อเสนองบ';
        out.push({ json: item, pairedItem: { item: k } });
        continue;
      }
    }
    if (p.action === 'pause_keyword') {
      const cand = (c.pause_candidates || []).find((x) => String(x.criterion_id) === String(p.criterion_id));
      if (!cand) { item.invalid_reason = 'criterion_id ไม่อยู่ในรายการคัดกรอง: ' + p.criterion_id; out.push({ json: item, pairedItem: { item: k } }); continue; }
      const key = 'kw-' + cand.ad_group_id + '~' + cand.criterion_id;
      Object.assign(item, {
        ad_group_id: cand.ad_group_id, ad_group_name: cand.ad_group_name, criterion_id: cand.criterion_id, keyword_text: cand.text,
        match_type: cand.match_type, is_brand: isBrand(cand.text), enabled_in_ad_group: cand.enabled_in_ad_group,
        metrics: { clicks: cand.clicks, cost: cand.cost, conversions: cand.conversions, impressions: cand.impressions },
        before_value: 'ENABLED', after_value: 'PAUSED', target_label: 'คีย์เวิร์ด "' + cand.text + '" [' + cand.match_type + '] · ' + cand.ad_group_name,
        entity_key: key,
        evidence: [
          { label: 'คลิก 7 วัน', value: fmt(cand.clicks) }, { label: 'ค่าใช้จ่าย 7 วัน', value: '฿' + fmt(cand.cost) },
          { label: 'Conversion 7 วัน', value: String(cand.conversions) }, { label: 'คีย์เวิร์ดที่เปิดในกลุ่ม', value: String(cand.enabled_in_ad_group) },
          ...ai],
      });
      if (usedKeys.has(key)) item.invalid_reason = 'ซ้ำกับข้อเสนอก่อนหน้า';
      else { usedKeys.add(key); item.valid = true; }
    } else if (p.action === 'set_keyword_bid') {
      const cand = (c.bid_candidates || []).find((x) => String(x.criterion_id) === String(p.criterion_id));
      const key = cand ? 'kw-' + cand.ad_group_id + '~' + cand.criterion_id : '';
      if (!cand) item.invalid_reason = 'criterion_id ไม่อยู่ในรายการ bid: ' + p.criterion_id;
      else if (usedKeys.has(key)) item.invalid_reason = 'ซ้ำกับข้อเสนอก่อนหน้า';
      else {
        usedKeys.add(key);
        Object.assign(item, {
          valid: true, ad_group_id: cand.ad_group_id, ad_group_name: cand.ad_group_name, criterion_id: cand.criterion_id, keyword_text: cand.text, match_type: cand.match_type,
          is_brand: isBrand(cand.text), before_amount: cand.current_bid, proposed_amount: cand.suggested_bid, change_pct: cand.change_pct,
          metrics: { clicks: cand.clicks, cost: cand.cost, conversions: cand.conversions, impressions: cand.impressions, roas: cand.roas, cpc: cand.cpc, organic_position: cand.organic_position, group: cand.group },
          before_value: '฿' + cand.current_bid, after_value: '฿' + cand.suggested_bid, target_label: 'คีย์เวิร์ด "' + cand.text + '" [' + cand.match_type + '] · ' + cand.ad_group_name, entity_key: key,
          evidence: [{ label: 'กลุ่ม', value: cand.group }, { label: 'CPC 7 วัน', value: '฿' + cand.cpc }, { label: 'ROAS 7 วัน', value: cand.roas + ' เท่า' }, { label: 'อันดับ organic', value: String(cand.organic_position ?? 'ไม่พบ') }, ...ai],
        });
      }
    } else if (p.action === 'add_negative_keywords') {
      const key = 'neg-' + kpi.campaign_id;
      const byText = new Map((c.negative_candidates || []).map((x) => [x.search_term, x]));
      const picked = [];
      for (const t of (p.search_terms || [])) {
        const cand = byText.get(t);
        if (cand && !picked.includes(cand)) picked.push(cand);
      }
      const chosen = picked.slice(0, maxNeg);
      if (!chosen.length) item.invalid_reason = 'ไม่มีคำค้นที่ตรงกับรายการคัดกรอง';
      else if (usedKeys.has(key)) item.invalid_reason = 'มีข้อเสนอคำเชิงลบของแคมเปญนี้แล้ว';
      else {
        usedKeys.add(key);
        const sum = (f) => chosen.reduce((s, x) => s + num(x[f]), 0);
        Object.assign(item, {
          match_type: matchType, is_brand: chosen.some((x) => isBrand(x.search_term)),
          metrics: { clicks: sum('clicks'), cost: r2(sum('cost')), conversions: r2(sum('conversions')), impressions: sum('impressions') },
          negatives: chosen.map((x) => ({ text: x.search_term, match_type: matchType, clicks: x.clicks, cost: x.cost, conversions: x.conversions })),
          negatives_count: chosen.length, before_value: '-', after_value: 'เพิ่มคำเชิงลบ ' + chosen.length + ' คำ',
          target_label: 'คำเชิงลบ ' + chosen.length + ' คำ · ' + kpi.campaign_name, entity_key: key,
          evidence: [
            { label: 'คำค้นหา', value: chosen.map((x) => x.search_term).join(', ') },
            { label: 'คลิก 7 วัน (รวม)', value: fmt(sum('clicks')) }, { label: 'ค่าใช้จ่าย 7 วัน (รวม)', value: '฿' + fmt(r2(sum('cost'))) },
            { label: 'Conversion 7 วัน (รวม)', value: String(r2(sum('conversions'))) }, ...ai],
        });
        item.valid = true;
      }
    } else {
      item.invalid_reason = 'action ไม่รองรับ: ' + p.action;
    }
    out.push({ json: item, pairedItem: { item: k } });
  }
});
return out;