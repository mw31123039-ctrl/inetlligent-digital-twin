import type { Navigation } from '../types'

/** One stop of the guided tour: the page it opens and the English source text (translated with $t). */
export interface TourStep { page: Navigation; icon: string; title: string; text: string }

export const tourSteps: readonly TourStep[] = [
  { page: 'Overview', icon: 'overview', title: 'Welcome to HumanTwin',
    text: 'This short tour shows the main parts of the workspace. Everything here is for learning and research with made-up examples. It does not diagnose real patients.' },
  { page: 'Body explorer', icon: 'body', title: 'Explore the body',
    text: 'Choose an area on the 3D body to see its anatomy, or start a short symptom interview for that area.' },
  { page: 'Clinical assistant', icon: 'sparkles', title: 'Clinical assistant',
    text: 'An interview that asks about warning signs first, explains why it asks each question and quotes its sources. It runs on this computer.' },
  { page: 'Care team', icon: 'team', title: 'Care team',
    text: 'Several AI helpers work on one request together, such as symptoms and images, and show what each of them did.' },
  { page: 'Patient twin', icon: 'activity', title: 'Patient twin',
    text: 'A personal model built from dated observations. It keeps every correction and source, and shows an experimental projection.' },
  { page: 'Health dashboard', icon: 'activity', title: 'Health dashboard',
    text: 'Charts of sample vital signs. The values are simulated, not measured by a device or taken from a patient.' },
  { page: 'Cancer research', icon: 'scan', title: 'Cancer research',
    text: 'Add one image of a supported type. An input check, a research model and a source-linked report follow. It never gives a diagnosis, stage or grade.' },
  { page: 'Dental studio', icon: 'tooth', title: 'Dental studio',
    text: 'A 3D tooth atlas, braces visualisation, dental cases and research data in one place.' },
  { page: 'Triage game', icon: 'game', title: 'Learning games',
    text: 'Practise triage decisions and surgical steps with made-up cases, where mistakes are safe.' },
  { page: 'Twin simulator', icon: 'pulse', title: 'Twin simulator',
    text: 'A living model of a made-up patient. Give medicines, fluids or an operation and watch the body react, while an assistant explains each change.' },
  { page: 'Overview', icon: 'shield', title: 'You are ready',
    text: 'Use the menu to go anywhere. Change the language, text size or dark mode at the top. Open this tour again from the help button.' },
]
