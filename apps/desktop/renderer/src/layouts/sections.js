import { AppWindow, History, LayoutDashboard, Send, Server, Settings, Smartphone, Workflow } from 'lucide-react';

/** Main navigation. `short` fits below the icon. `pending` says when an unfinished section is planned. */
export const sections = [
  { id: 'client', label: 'API Client', short: 'API', icon: Send },
  { id: 'dashboard', label: 'Projects', short: 'Projects', icon: LayoutDashboard },
  { id: 'workflows', label: 'Workflow Builder', short: 'Workflows', icon: Workflow },
  { id: 'mocks', label: 'Mock Servers', short: 'Mocks', icon: Server },
  { id: 'playground', label: 'UI Playground', short: 'Playground', icon: AppWindow },
  { id: 'history', label: 'History', short: 'History', icon: History },
  { id: 'inspector', label: 'Network Inspector', short: 'Inspector', icon: Smartphone },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: Settings },
];
