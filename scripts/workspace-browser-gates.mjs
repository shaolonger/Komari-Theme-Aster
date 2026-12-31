// Exercise real Link / POP transitions in a single document. A reload would
// lose the saved DOM reference even if the replacement grid looked identical.
export async function checkWorkspace({ cdp, origin, waitUntil, failGate, count, captureScreenshot, mobile }) {
  const value = code => cdp.value(code);
  const wait = code => waitUntil(cdp, code, 10000);
  const click = selector => value('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const exists = selector => wait('!!document.querySelector(' + JSON.stringify(selector) + ')');
  const shot = async name => {
    if (process.env.WORKSPACE_SCREENSHOTS) await captureScreenshot(cdp, process.env.WORKSPACE_SCREENSHOTS + name + '.png');
  };
  const menu = async path => {
    await click('.cupertino-mobile-menu');
    const selector = '.cupertino-top-navigation a[href="' + path + '"]';
    await exists(selector);
    await click(selector);
  };
  await cdp.call("Emulation.setDeviceMetricsOverride", {
    width: mobile ? 375 : 1536, height: mobile ? 812 : 900, deviceScaleFactor: 1, mobile,
  });
  await cdp.call("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage" });
  await cdp.call("Page.navigate", {url: origin + '/?status=all'});
  await wait("document.querySelectorAll('.crystal-name').length===60");
  const scheme = mobile ? "crystal-dark" : "crystal-light";
  await wait('document.documentElement.dataset.themeStyle==="' + scheme + '"');
  await wait("document.querySelector('.cupertino-home-search input') && document.body.scrollHeight>1800");
  await wait('document.querySelectorAll(".crystal-card .crystal-resources").length===60');
  await value('document.fonts.ready.then(()=>true)');
  const card = '.crystal-card[data-node="node-0"]';
  await exists(card + ' .crystal-ip-toggle[aria-expanded=false]');
  await click(card + ' .crystal-ip-toggle');
  await click(card + ' .crystal-family-tabs button:last-child');
  await exists(card + ' .aurora-city select option:nth-child(2)');
  await value(`(() => {
    const select = document.querySelector('${card} .aurora-city select');
    select.value = '上海';
    select.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await wait('document.querySelectorAll(".crystal-route-value").length>0');
  await value('window.originalCard=document.querySelectorAll(".crystal-name")[15]; originalCard.scrollIntoView({block:"center",behavior:"instant"})');
  await wait("scrollY>100");
  const start = await value('scrollY');
  const samples = [];
  const initial = count();
  failGate(initial.routes > 0 && initial.speeds > 0 && initial.ping > 0, "Missing initial dashboard data");
  const returned = async () => {
    await wait('!document.querySelector(".workspace-panel") && originalCard.offsetWidth>0');
    failGate(await value('originalCard.isConnected && document.querySelectorAll(".crystal-name").length===60 && location.search==="?status=all"'),
      'Lost dashboard identity or filters after switching views');
    failGate(await value(`document.querySelector('${card} .crystal-ip-toggle').ariaExpanded==='true' &&
      document.querySelector('${card} .crystal-family-tabs button:last-child').ariaPressed==='true' &&
      document.querySelector('${card} .aurora-city select').value==='上海'`), 'Lost IP expansion, family or city selection');
    const end = await value('scrollY');
    failGate(Math.abs(end-start)<3, 'Lost dashboard scroll position: ' + start + ' -> ' + end);
  };
  const close = async () => {
    await click('.workspace-bar [aria-label="关闭工作区"]');
    await returned();
  };
  const rounds = mobile ? 1 : Number(process.env.WORKSPACE_ROUNDS || 2);
  for (let i=0; i<rounds; i++) {
    await value('originalCard.click()');
    await exists('.workspace-panel .cupertino-instance');
    await wait('document.querySelector(".workspace-content").scrollHeight>300');
    if (!i) {
      await shot(scheme + '-drawer');
      // Sample after the slide-in animation even when screenshot capture is disabled.
      const box = await value(`(async () => {
        const panel = document.querySelector(".workspace-panel");
        await Promise.all(panel.getAnimations().map(animation => animation.finished));
        return panel.getBoundingClientRect().left;
      })()`);
      failGate(mobile ? box===0 : box>250, 'Wrong drawer width: ' + box);
      await click('#instance-view-ping');
      await wait('location.search.includes("focus=ping")');
      const position = 'document.querySelector(".workspace-position")?.textContent';
      const original = JSON.stringify(await value(position));
      await click('[aria-label="下一台 VPS"]');
      await wait(`location.pathname!==originalCard.pathname && ${position}!==${original}`);
      await wait('document.querySelector("#instance-view-ping")?.ariaSelected==="true"');
      await click('[aria-label="上一台 VPS"]');
      await wait(`location.pathname===originalCard.pathname && ${position}===${original}`);
      if (!mobile) {
        await click('.workspace-resize');
        await wait('originalCard.offsetWidth===0');
        await click('.workspace-resize');
        await wait('originalCard.offsetWidth>0');
      }
      await value('history.back()');
      await returned();
      await click('.cupertino-notifications');
      await exists('.workspace-panel .home-ops-panel');
      await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
      await returned();
    } else await close();
    for (const [path,selector] of [['/performance','.pf-board'],['/compare','.compare-page'],['/?view=theme-manage','.aster-studio']]) {
      await menu(path);
      await exists('.workspace-panel ' + selector);
      await wait('!originalCard.offsetWidth');
      if (!i) await shot(scheme + '-' + selector.slice(1));
      failGate(await value('document.documentElement.scrollWidth<=innerWidth+1 && document.querySelector(".workspace-panel").offsetWidth<=innerWidth'), 'Workspace overflow: ' + path);
      await close();
    }
    if (rounds >= 5 && (i === 1 || i === Math.floor(rounds/2) || i === rounds-1)) {
      await cdp.call("HeapProfiler.collectGarbage");
      const { usedSize } = await cdp.call("Runtime.getHeapUsage");
      const { nodes, jsEventListeners } = await cdp.call("Memory.getDOMCounters");
      samples.push({ round:i+1, usedSize, nodes, jsEventListeners });
    }
  }
  const final = count();
  failGate(final.routes===initial.routes && final.speeds===initial.speeds && final.ping===initial.ping,
    'Dashboard batch repeated: ' + JSON.stringify({initial,final}));
  await menu('/?view=theme-manage&section=network&panel=plans');
  await exists('.workspace-panel #network-plans');
  await close();
  await cdp.call('Page.navigate',{url:origin + '/instance/node-2'});
  await exists('.cupertino-instance');
  failGate(await value('!document.querySelector(".home-workspace,.workspace-panel")'), 'Direct link mounted the dashboard');
  return {scheme, rounds, nodes:60, initial, final, samples};
}
