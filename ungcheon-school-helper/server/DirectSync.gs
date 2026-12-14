// Only a one-way change marker is readable. The server has already checked
// the staff/mobile session and the roster before this helper can be called.
function syncHintEnabled_(config) {
  return config && config.schoolId === 'ungcheon' && config.projectId === 'ungcheon-school-helper' &&
    PropertiesService.getScriptProperties().getProperty('UNG_DIRECT_SYNC_ENABLED') === '1';
}
function syncHintForSession_(body, staff) {
  try {
    const ctx = migrationBackendContext_;
    if (!ctx || ctx.quotaBackup || !/^[0-9a-f]{64}$/.test(ctx.syncStamp || '') || !syncHintEnabled_(migrationPrimaryConfig_())) return null;
    const props = PropertiesService.getScriptProperties();
    const token = staff ? body.staffToken : body.accessToken;
    if (!token) return null;
    const session = staff || JSON.parse(props.getProperty(MOBILE_SESSION_PROPERTY_PREFIX +
      sha256_(token).replace(/[^A-Za-z0-9]/g,'').slice(0,40)) || '{}');
    const now = Math.floor(Date.now()/1000);
    const until = Math.min(Math.floor(Number(session.expiresAt)/1000),now+1800);
    if (!Number.isSafeInteger(until) || until <= now + 30) return null;
    const issuer = props.getProperty('UNG_SYNC_ISSUER');
    const apiKey = props.getProperty('UNG_SYNC_WEB_KEY');
    const signingKey = props.getProperty('UNG_SYNC_SIGNING_PEM');
    const owner = staff ? staff.name : session.viewerName;
    if (!owner || !signingKey || !/^[a-z0-9-]+@ungcheon-school-helper\.iam\.gserviceaccount\.com$/.test(issuer) || !apiKey) return null;
    const encode = function(value) { return Utilities.base64EncodeWebSafe(JSON.stringify(value)).replace(/=+$/,''); };
    const payload = {iss:issuer,sub:issuer,aud:'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat:now,exp:Math.min(until,now+120),uid:'sync-'+migrationHash_(['sync-owner',owner,signingKey]),
      claims:{syncSchool:'ungcheon',syncUntil:until}};
    const input = encode({alg:'RS256',typ:'JWT'})+'.'+encode(payload);
    const signature = Utilities.computeRsaSha256Signature(input,signingKey);
    return {customToken:input+'.'+Utilities.base64EncodeWebSafe(signature).replace(/=+$/,''),apiKey:apiKey,stamp:ctx.syncStamp,until:until};
  } catch (_) { return null; }
}
