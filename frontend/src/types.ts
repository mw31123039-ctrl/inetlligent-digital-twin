export type RegionId = 'eyes' | 'head' | 'chest' | 'abdomen' | 'arms' | 'legs'
export type ViewMode = '2d' | '3d'
export type Navigation = 'Overview' | 'Body explorer' | 'Clinical assistant' | 'Care team' | 'Dental studio' | 'Patient twin' | 'Health dashboard' | 'Cancer research' | 'Cell Strike' | 'Triage game' | 'Surgery game' | 'Twin simulator' | 'Assessments' | 'History' | 'Settings'
export interface Region { id: RegionId; label: string; description: string; symptomOptions: string[]; locationQuestion: string; locations: string[] }
export interface Message { id: string; role: 'assistant' | 'user'; text: string }
export interface Answers { symptom: string; location: string; onset: string; character: string }
export interface Assessment {
  id: string
  region: RegionId
  side?: 'left' | 'right'
  answers: Answers
  pain: number
  messages: Message[]
  createdAt: string
}
export interface DemoSettings { rememberHistory: boolean; reducedMotion: boolean; failNextResponse: boolean }
export interface SymptomService {
  respond(region: RegionId, step: number, answer: string): Promise<{ message: string; options: string[]; complete: boolean }>
}
