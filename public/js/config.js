window.LK_API_BASE = 'https://used-logistics-reforms-savings.trycloudflare.com';
function API(path){const b=(window.LK_API_BASE||'').replace(/\/+$/,'');return b+'/'+path.replace(/^\/+/, '');}
