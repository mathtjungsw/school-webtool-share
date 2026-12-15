// Only the first shared request needs to resolve the Firestore receipt.
// No password, Firebase ID token or refresh token is sent to Apps Script.
function loginDigest_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8)
    .map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
}
function loginReceipt_(token,channel,key,viewer) {
  if (typeof token !== 'string' || token.length>500 || !/^fl[12]\.[a-f0-9]{64}\..+$/.test(token)) return null;
  let name;
  try {name=decodeURIComponent(token.slice(69));} catch (_) {return null;}
  if (!name || name!==clean_(name,30) || (viewer && viewer!==name)) return null;
  const cfg=migrationPrimaryConfig_();
  if (!migrationPrimaryServing_(cfg) || cfg.projectId!=='ungcheon-school-helper' || cfg.schoolId!=='ungcheon') return null;
  const doc=migrationPrimaryRepository_(cfg).get('loginTickets/'+loginDigest_(token));
  const proof=doc && doc.data;
  if (!proof || proof.channel!==channel || proof.owner!==loginDigest_('ungcheon.staff.v1/'+loginDigest_(name)) ||
      !(proof.issued instanceof Date) || !isFinite(proof.issued.getTime()) || proof.issued.getTime()>Date.now()+60000) return null;
  const expiresAt=proof.issued.getTime()+(token.startsWith('fl2.') ? 360 : (channel==='pc'?120:72))*3600000;
  if (expiresAt<=Date.now()) return null;
  const properties=PropertiesService.getScriptProperties();
  if (channel==='pc') staffAssertViewer_(name);
  const session=channel==='pc'?{name:name,expiresAt:expiresAt,version:staffAuthVersion_()}:
    {viewerName:name,expiresAt:expiresAt,authVersion:mobileSessionAuthVersion_(properties).current};
  return migrationWithSourceLock_(function(){
    const existing=properties.getProperty(key);
    if (existing) return existing;
    // Legacy logins also do this cleanup, but a fully migrated school may have none.
    const all=properties.getProperties();
    Object.keys(all).forEach(function(k){
      if (!/^UNG_(STAFF|MOBILE)_SESSION_/.test(k)) return;
      try { if(Number(JSON.parse(all[k]).expiresAt)<Date.now()-60000) properties.deleteProperty(k); } catch (_) {}
    });
    const encoded=JSON.stringify(session);
    properties.setProperty(key,encoded);
    return encoded;
  });
}
function closeLoginReceipt_(key,expiresAt) {
  // Preserve a tombstone until the original receipt can no longer be redeemed.
  migrationWithSourceLock_(function(){
    PropertiesService.getScriptProperties().setProperty(key,JSON.stringify({expiresAt:expiresAt,closed:true}));
  });
}
