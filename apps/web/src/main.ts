import './style.css';
import { state, subscribe } from './state';
import { openConnect, startSaved } from './ui/connect';
import { Office } from './office/Office';
import { renderSidebar, renderTopbar } from './ui/chrome';
import { openAgent } from './ui/agentPanel';
import { openBoard } from './ui/board';
import { openMeeting } from './ui/meetingPanel';

import { showSpriteGallery } from './ui/spriteGallery';
import { unlock } from './ui/lock';

let office: Office | null = null;

renderTopbar(document.getElementById('topbar')!);
renderSidebar(document.getElementById('sidebar')!);

subscribe((ev) => {
  if (ev.type === 'snapshot' && !office) {
    office = new Office(document.getElementById('office') as HTMLCanvasElement, document.getElementById('overlay')!);
    office.onAction = (a) => {
      if (a.kind === 'agent') openAgent(a.id);
      else if (a.kind === 'board') openBoard(a.projectId);
      else openMeeting();
    };
    (window as unknown as { office: Office }).office = office;
    document.fonts?.ready.then(() => office?.drawBoard());
  }
  if (!office) return;
  switch (ev.type) {
    case 'snapshot':
      office.syncAgents();
      office.drawBoard();
      office.syncHelpers();
      break;
    case 'helpers':
      office.syncHelpers();
      break;
    case 'agent':
      office.onAgentStatus(ev.status.id);
      break;
    case 'task':
    case 'task_deleted':
    case 'filter':
      office.drawBoard();
      break;
    case 'meeting':
      office.onMeetingChange();
      break;
    case 'message':
      if (state.agents.has(ev.message.from) && (ev.message.channel === 'office' || ev.message.channel.startsWith('meeting:') || ev.message.channel.startsWith('agent:'))) {
        office.say(ev.message.from, ev.message.text);
      }
      break;
  }
});

// nothing loads until the password lock (if configured) is open
void unlock().then(async () => {
  if (location.hash === '#sprites') return showSpriteGallery();
  if (!(await startSaved())) openConnect();
});
