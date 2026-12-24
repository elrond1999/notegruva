fly machines list --json 2>/dev/null | python3 -c "
import json,sys
for m in sorted([m for m in json.load(sys.stdin) if m['name']!='prober'],key=lambda m:(m['config'].get('metadata',{}).get('fly_process_group',''),m['id'])): print(' ',m['config'].get('metadata',{}).get('fly_process_group'), m['id'], m['state'], m['config']['image'].split(':')[-1][-6:], [s.get('autostop') for s in m['config'].get('services',[])], m['config'].get('metadata',{}).get('fly_bluegreen_deployment_tag',''))"
