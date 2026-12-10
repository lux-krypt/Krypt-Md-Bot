window.LK_API_BASE = 'https://bot-api.luxkrypt.name.ng';
function API(path){const b=(window.LK_API_BASE||'').replace(/\/+$/,'');return b+'/'+path.replace(/^\/+/, '');}
