/**
 * Content for the "Operating theatre" learning game. Two simplified procedures built around the WHO Surgical Safety
 * Checklist (Sign In, Time Out, Sign Out). The steps are a teaching sequence for a game, not a clinical protocol.
 * All visible text is English and translated through src/i18n/locales/surgery.ts.
 */
export type ToolId = 'marker' | 'antiseptic' | 'drape' | 'scalpel' | 'retractor' | 'forceps' | 'tie' | 'scissors' | 'suction' | 'suture' | 'dressing' | 'syringe' | 'saline'
export type Scene = 'body' | 'inside' | 'arm'
export type SourceId = 'who-checklist' | 'nhs-appendicitis' | 'nhs-cuts' | 'teaching'
export type ComplicationId = 'bleeding' | 'stump_leak' | 'retained_swab' | 'late_bleeding' | 'masked_nerve' | 'pain' | 'infection' | 'foreign_body' | 'latex_reaction' | 'allergy_reaction'

export interface Choice { id: string; label: string; correct: boolean; feedback: string; complication?: ComplicationId }
export type StepAction = { type: 'check' } | { type: 'choice'; prompt: string; choices: Choice[] } | { type: 'tool'; tool: ToolId; zone: string }
export interface Step {
  id: string
  phase: string
  label: string
  why: string
  action: StepAction
  /** Steps that must be complete first. */
  after?: string[]
  /** A safety-critical step: doing something that needs it while it is missing is a critical violation. */
  critical?: boolean
  /** Doing this step while `missing` is not done causes `complication` (exam mode; guided mode blocks it). */
  risks?: { missing: string; complication: ComplicationId }[]
  source: SourceId
}
export interface Zone {
  id: string; scene: Scene; label: string; cx: number; cy: number; rx: number; ry: number
  /** A tool aimed at a step's zone also works on any zone inside it (a click on the marked spot is also on the abdomen). */
  parent?: string
  /** Shown only once this step is done, and (optionally) until another step is done. */
  after?: string
  until?: string
}
export interface Procedure {
  id: 'laceration' | 'appendix'
  level: number
  title: string
  summary: string
  patient: string
  record: string[]
  /** The step that connects the patient monitor, or null when there is no monitor. */
  monitor: string | null
  /** The default scene, and the steps between which the view is inside the body. */
  scene: Scene
  inside?: { from: string; until: string }
  parSeconds: number
  phases: { id: string; label: string; when: string }[]
  steps: Step[]
  zones: Zone[]
  wrongSite?: { zone: string; message: string }
}

export const TOOLS: { id: ToolId; label: string }[] = [
  { id: 'marker', label: 'Skin marker' }, { id: 'antiseptic', label: 'Antiseptic' }, { id: 'drape', label: 'Sterile drape' },
  { id: 'syringe', label: 'Local anaesthetic' }, { id: 'saline', label: 'Saline wash' }, { id: 'scalpel', label: 'Scalpel' },
  { id: 'retractor', label: 'Retractor' }, { id: 'forceps', label: 'Forceps' }, { id: 'tie', label: 'Suture tie' },
  { id: 'scissors', label: 'Scissors' }, { id: 'suction', label: 'Suction and swab' }, { id: 'suture', label: 'Needle and suture' },
  { id: 'dressing', label: 'Dressing' },
]

export const COMPLICATIONS: Record<ComplicationId, { label: string; text: string; points: number }> = {
  bleeding: { label: 'Bleeding', text: 'The appendix artery was cut before it was tied. Blood pressure is falling.', points: 150 },
  stump_leak: { label: 'Leak from the bowel', text: 'The base of the appendix was not tied, so bowel contents can leak and cause a serious infection.', points: 150 },
  retained_swab: { label: 'Swab left inside', text: 'The wound was closed without counting. A swab was left inside the patient: a "never event".', points: 300 },
  late_bleeding: { label: 'Bleeding after closing', text: 'The area was closed without checking for bleeding. The patient may need another operation.', points: 150 },
  masked_nerve: { label: 'Nerve injury missed', text: 'Numbing medicine was given before sensation and movement were checked, so a cut nerve or tendon could be missed.', points: 150 },
  pain: { label: 'Patient in pain', text: 'The wound was stitched before it was numbed. The patient felt every stitch.', points: 120 },
  infection: { label: 'Wound infection', text: 'The wound was closed without washing it out. Dirt trapped inside can cause infection.', points: 120 },
  foreign_body: { label: 'Glass left in the wound', text: 'The wound was closed without looking inside. A piece of glass was sealed in.', points: 150 },
  latex_reaction: { label: 'Allergic reaction to latex', text: 'Latex gloves were used on a patient with a latex allergy.', points: 150 },
  allergy_reaction: { label: 'Allergic reaction to an antibiotic', text: 'An antibiotic the patient is allergic to was chosen.', points: 200 },
}

export const SOURCES: Record<SourceId, { label: string; url?: string }> = {
  'who-checklist': { label: 'WHO Surgical Safety Checklist (2009)', url: 'https://www.who.int/teams/integrated-health-services/patient-safety/research/safe-surgery/tool-and-resources' },
  'nhs-appendicitis': { label: 'NHS: Appendicitis', url: 'https://www.nhs.uk/conditions/appendicitis/' },
  'nhs-cuts': { label: 'NHS: Cuts and grazes', url: 'https://www.nhs.uk/conditions/cuts-and-grazes/' },
  teaching: { label: 'Simplified teaching sequence (not a clinical protocol)' },
}

const laceration: Procedure = {
  id: 'laceration', level: 1, title: 'Stitch a cut on the forearm', parSeconds: 120, monitor: null, scene: 'arm',
  summary: 'A 4 cm cut from broken glass. Clean it, numb it, look inside and close it, without forgetting the safety checks.',
  patient: 'Sara, 34, cut her forearm on a broken glass at home an hour ago.',
  record: ['Allergy: latex', 'No other illnesses', 'Tetanus vaccine: not sure when'],
  phases: [
    { id: 'prepare', label: 'Prepare', when: 'Before touching the wound' },
    { id: 'repair', label: 'Repair', when: 'Treating the wound' },
    { id: 'finish', label: 'Finish', when: 'Before the patient leaves' },
  ],
  steps: [
    { id: 'l-identity', phase: 'prepare', label: 'Confirm the patient’s name, date of birth and consent', why: 'Every procedure starts by making sure it is the right patient and that they agree.', action: { type: 'check' }, critical: true, source: 'who-checklist' },
    { id: 'l-allergy', phase: 'prepare', label: 'Check allergies and choose gloves', why: 'The record shows a latex allergy, so latex-free gloves are needed.', critical: true, source: 'who-checklist',
      action: { type: 'choice', prompt: 'The record says: latex allergy. Which gloves do you use?', choices: [
        { id: 'latex-free', label: 'Latex-free sterile gloves', correct: true, feedback: 'Right: latex-free gloves avoid an allergic reaction.' },
        { id: 'latex', label: 'Ordinary latex gloves', correct: false, feedback: 'The patient is allergic to latex. Always read the allergy record first.', complication: 'latex_reaction' },
      ] } },
    { id: 'l-hands', phase: 'prepare', label: 'Clean your hands and put on the gloves', why: 'Clean hands and sterile gloves protect the wound from germs.', action: { type: 'check' }, after: ['l-identity', 'l-allergy'], source: 'teaching' },
    { id: 'l-tetanus', phase: 'prepare', label: 'Ask about tetanus vaccination', why: 'A dirty cut can cause tetanus. If the patient is not sure, they may need a booster.', action: { type: 'check' }, source: 'nhs-cuts' },
    { id: 'l-assess', phase: 'repair', label: 'Check feeling, movement and blood flow beyond the cut', why: 'This must be done before numbing: afterwards you cannot tell whether a nerve or tendon is cut.', action: { type: 'check' }, after: ['l-hands'], critical: true, source: 'teaching' },
    { id: 'l-anaesthetic', phase: 'repair', label: 'Numb the wound edges with local anaesthetic', why: 'Numbing makes washing and stitching painless.', action: { type: 'tool', tool: 'syringe', zone: 'edges' }, after: ['l-hands', 'l-assess'], critical: true, risks: [{ missing: 'l-assess', complication: 'masked_nerve' }], source: 'teaching' },
    { id: 'l-irrigate', phase: 'repair', label: 'Wash out the wound with saline', why: 'Washing removes dirt and germs and lowers the risk of infection.', action: { type: 'tool', tool: 'saline', zone: 'wound' }, after: ['l-anaesthetic'], critical: true, source: 'teaching' },
    { id: 'l-explore', phase: 'repair', label: 'Look inside and remove any glass', why: 'Glass cuts often leave small pieces behind. Closing over them causes pain and infection.', action: { type: 'tool', tool: 'forceps', zone: 'wound' }, after: ['l-irrigate'], critical: true, source: 'nhs-cuts' },
    { id: 'l-suture', phase: 'repair', label: 'Close the cut with stitches', why: 'Stitches hold the edges together so the skin heals with a thin scar.', action: { type: 'tool', tool: 'suture', zone: 'wound' }, after: ['l-anaesthetic', 'l-irrigate', 'l-explore'],
      risks: [{ missing: 'l-anaesthetic', complication: 'pain' }, { missing: 'l-irrigate', complication: 'infection' }, { missing: 'l-explore', complication: 'foreign_body' }], source: 'teaching' },
    { id: 'l-dressing', phase: 'repair', label: 'Cover it with a clean dressing', why: 'A dressing keeps the stitched wound clean while it starts to heal.', action: { type: 'tool', tool: 'dressing', zone: 'wound' }, after: ['l-suture'], source: 'nhs-cuts' },
    { id: 'l-sharps', phase: 'finish', label: 'Count the needles and put sharps in the sharps bin', why: 'Counting makes sure no needle is lost and protects staff from needle injuries.', action: { type: 'check' }, after: ['l-suture'], critical: true, source: 'who-checklist' },
    { id: 'l-advice', phase: 'finish', label: 'Give aftercare advice and a date to remove the stitches', why: 'Keep it clean and dry, watch for redness or pus, and remove the stitches in about 7 to 10 days on the arm.', action: { type: 'check' }, after: ['l-dressing'], source: 'nhs-cuts' },
  ],
  zones: [
    { id: 'wound', scene: 'arm', label: 'Wound', cx: 230, cy: 132, rx: 58, ry: 16, parent: 'edges' },
    { id: 'edges', scene: 'arm', label: 'Skin around the wound', cx: 230, cy: 132, rx: 82, ry: 36, parent: 'arm' },
    { id: 'arm', scene: 'arm', label: 'Forearm', cx: 230, cy: 132, rx: 205, ry: 48 },
  ],
}

const appendix: Procedure = {
  id: 'appendix', level: 2, title: 'Remove an inflamed appendix', parSeconds: 420, monitor: 'a-oximeter', scene: 'body', inside: { from: 'a-incision', until: 'a-close' },
  summary: 'Open removal of the appendix, simplified. Today most are removed by keyhole surgery; the open method shows every step.',
  patient: 'Daniel, 22, has had pain moving to the lower right of his tummy since yesterday, with a fever. The surgeon diagnosed appendicitis.',
  record: ['Allergy: penicillin (rash and swelling)', 'Operation: removal of the appendix', 'Site: right lower abdomen', 'Last ate: 10 hours ago', 'Ultrasound: inflamed appendix'],
  phases: [
    { id: 'sign_in', label: 'Sign In', when: 'Before anaesthesia' },
    { id: 'time_out', label: 'Time Out', when: 'Before the first cut' },
    { id: 'operation', label: 'Operation', when: 'The procedure' },
    { id: 'sign_out', label: 'Sign Out', when: 'Before the patient leaves the theatre' },
  ],
  steps: [
    { id: 'a-identity', phase: 'sign_in', label: 'Confirm identity, operation, site and consent', why: 'The patient confirms who they are, what operation they agreed to, and where.', action: { type: 'check' }, critical: true, source: 'who-checklist' },
    { id: 'a-mark', phase: 'sign_in', label: 'Mark the operation site', why: 'A mark on the skin prevents operating on the wrong side.', action: { type: 'tool', tool: 'marker', zone: 'rlq' }, after: ['a-identity'], critical: true, source: 'who-checklist' },
    { id: 'a-machine', phase: 'sign_in', label: 'Check the anaesthesia machine and medicines', why: 'Equipment and drugs are checked before the patient is put to sleep.', action: { type: 'check' }, source: 'who-checklist' },
    { id: 'a-oximeter', phase: 'sign_in', label: 'Attach the pulse oximeter and check it works', why: 'It measures oxygen levels continuously during the anaesthetic.', action: { type: 'check' }, critical: true, source: 'who-checklist' },
    { id: 'a-allergy', phase: 'sign_in', label: 'Ask about allergies', why: 'Some medicines given during surgery can cause severe allergic reactions.', critical: true, source: 'who-checklist',
      action: { type: 'choice', prompt: 'Does the patient have a known allergy?', choices: [
        { id: 'penicillin', label: 'Yes: penicillin. Record it and tell the team.', correct: true, feedback: 'Right. The whole team now knows to avoid penicillin.' },
        { id: 'none', label: 'No known allergies', correct: false, feedback: 'The record shows a penicillin allergy. Missing it could cause a severe reaction.' },
      ] } },
    { id: 'a-airway', phase: 'sign_in', label: 'Assess the airway and the risk of vomiting into the lungs', why: 'A difficult airway or a full stomach needs special equipment and help ready.', action: { type: 'check' }, source: 'who-checklist' },
    { id: 'a-blood', phase: 'sign_in', label: 'Assess the risk of losing more than 500 ml of blood', why: 'If heavy bleeding is possible, blood and IV access are prepared in advance.', action: { type: 'check' }, source: 'who-checklist' },
    { id: 'a-induce', phase: 'sign_in', label: 'Start the anaesthetic (the patient goes to sleep)', why: 'The anaesthetist starts only after the Sign In checks are complete.', action: { type: 'check' },
      after: ['a-identity', 'a-mark', 'a-machine', 'a-oximeter', 'a-allergy', 'a-airway', 'a-blood'], critical: true, source: 'who-checklist' },
    { id: 'a-team', phase: 'time_out', label: 'Team members introduce themselves by name and role', why: 'People who know each other’s names speak up sooner when something looks wrong.', action: { type: 'check' }, after: ['a-induce'], source: 'who-checklist' },
    { id: 'a-confirm', phase: 'time_out', label: 'Confirm patient, site and operation out loud', why: 'A last check by the whole team, just before the first cut.', action: { type: 'check' }, after: ['a-induce'], critical: true, source: 'who-checklist' },
    { id: 'a-antibiotic', phase: 'time_out', label: 'Give the preventive antibiotic within 60 minutes before the cut', why: 'An antibiotic shortly before the cut lowers the risk of wound infection.', after: ['a-induce'], critical: true, source: 'who-checklist',
      action: { type: 'choice', prompt: 'Which antibiotic plan is right for this patient?', choices: [
        { id: 'safe', label: 'The prescribed antibiotic that is safe with a penicillin allergy', correct: true, feedback: 'Right: given now, within 60 minutes of the cut, and safe for this patient.' },
        { id: 'penicillin', label: 'The usual penicillin-type antibiotic', correct: false, feedback: 'This patient is allergic to penicillin.', complication: 'allergy_reaction' },
        { id: 'none', label: 'No antibiotic is needed', correct: false, feedback: 'Antibiotics before the cut reduce wound infection after appendix surgery.' },
      ] } },
    { id: 'a-events', phase: 'time_out', label: 'Review critical events: key steps, expected blood loss, concerns', why: 'Everyone knows what could go wrong and what to do if it does.', action: { type: 'check' }, after: ['a-induce'], source: 'who-checklist' },
    { id: 'a-imaging', phase: 'time_out', label: 'Display the essential imaging', why: 'The ultrasound images are on screen for the surgeon to check.', action: { type: 'check' }, after: ['a-induce'], source: 'who-checklist' },
    { id: 'a-scrub', phase: 'operation', label: 'Scrub hands, put on a sterile gown and gloves', why: 'The surgical scrub and sterile clothing keep germs out of the wound.', action: { type: 'check' }, source: 'teaching' },
    { id: 'a-prep', phase: 'operation', label: 'Clean the skin with antiseptic', why: 'Antiseptic kills germs on the skin around the operation site.', action: { type: 'tool', tool: 'antiseptic', zone: 'abdomen' }, after: ['a-scrub', 'a-induce'], source: 'teaching' },
    { id: 'a-drape', phase: 'operation', label: 'Cover the patient with sterile drapes', why: 'Drapes leave only the clean operation site uncovered.', action: { type: 'tool', tool: 'drape', zone: 'abdomen' }, after: ['a-prep'], source: 'teaching' },
    { id: 'a-incision', phase: 'operation', label: 'Make the cut over the marked spot', why: 'The cut is made in the lower right, over the appendix.', action: { type: 'tool', tool: 'scalpel', zone: 'rlq' },
      after: ['a-drape', 'a-team', 'a-confirm', 'a-antibiotic', 'a-events', 'a-imaging'], critical: true, source: 'nhs-appendicitis' },
    { id: 'a-retract', phase: 'operation', label: 'Open the muscle layers with retractors', why: 'The muscles are separated and held open to reach the inside of the abdomen.', action: { type: 'tool', tool: 'retractor', zone: 'wound' }, after: ['a-incision'], source: 'teaching' },
    { id: 'a-deliver', phase: 'operation', label: 'Find the appendix and lift it out', why: 'The appendix hangs from the first part of the large bowel.', action: { type: 'tool', tool: 'forceps', zone: 'appendix' }, after: ['a-retract'], source: 'teaching' },
    { id: 'a-vessels', phase: 'operation', label: 'Tie off the appendix’s blood vessels', why: 'The appendix artery must be tied before cutting, or it bleeds.', action: { type: 'tool', tool: 'tie', zone: 'mesoappendix' }, after: ['a-deliver'], critical: true, source: 'teaching' },
    { id: 'a-base', phase: 'operation', label: 'Tie the base of the appendix', why: 'A tie at the base seals the bowel so nothing leaks out.', action: { type: 'tool', tool: 'tie', zone: 'base' }, after: ['a-deliver'], critical: true, source: 'teaching' },
    { id: 'a-remove', phase: 'operation', label: 'Cut and remove the appendix', why: 'The appendix is cut just above the tie and sent to the laboratory.', action: { type: 'tool', tool: 'scissors', zone: 'base' }, after: ['a-vessels', 'a-base'],
      risks: [{ missing: 'a-vessels', complication: 'bleeding' }, { missing: 'a-base', complication: 'stump_leak' }], source: 'teaching' },
    { id: 'a-haemostasis', phase: 'operation', label: 'Check for bleeding and dry the area', why: 'Any bleeding point is found and stopped before closing.', action: { type: 'tool', tool: 'suction', zone: 'field' }, after: ['a-remove'], source: 'teaching' },
    { id: 'a-count', phase: 'operation', label: 'Count swabs, instruments and needles', why: 'Everything that went in must come out. A count before closing prevents leaving items inside.', action: { type: 'check' }, after: ['a-remove'], critical: true, source: 'who-checklist' },
    { id: 'a-close', phase: 'operation', label: 'Close the muscle layers and skin', why: 'Each layer is stitched back so the wound heals strongly.', action: { type: 'tool', tool: 'suture', zone: 'wound' }, after: ['a-haemostasis', 'a-count'],
      risks: [{ missing: 'a-count', complication: 'retained_swab' }, { missing: 'a-haemostasis', complication: 'late_bleeding' }], source: 'teaching' },
    { id: 'a-dressing', phase: 'operation', label: 'Put on a sterile dressing', why: 'The dressing protects the wound in the first days.', action: { type: 'tool', tool: 'dressing', zone: 'rlq' }, after: ['a-close'], source: 'teaching' },
    { id: 'a-name', phase: 'sign_out', label: 'Record the name of the operation', why: 'The record must say exactly what was done.', action: { type: 'check' }, after: ['a-dressing'], source: 'who-checklist' },
    { id: 'a-counts', phase: 'sign_out', label: 'Confirm the counts are correct', why: 'The nurse confirms out loud that all swabs, instruments and needles are accounted for.', action: { type: 'check' }, after: ['a-dressing'], critical: true, source: 'who-checklist' },
    { id: 'a-specimen', phase: 'sign_out', label: 'Label the appendix specimen with the patient’s details', why: 'A wrongly labelled specimen can give someone else’s result to this patient.', action: { type: 'check' }, after: ['a-remove'], source: 'who-checklist' },
    { id: 'a-equipment', phase: 'sign_out', label: 'Report any equipment problems', why: 'Faulty equipment is fixed before the next patient.', action: { type: 'check' }, after: ['a-dressing'], source: 'who-checklist' },
    { id: 'a-recovery', phase: 'sign_out', label: 'Hand over key concerns for recovery', why: 'The recovery team needs to know about the allergy, pain relief and what to watch for.', action: { type: 'check' }, after: ['a-dressing'], source: 'who-checklist' },
  ],
  zones: [
    { id: 'rlq', scene: 'body', label: 'Lower right abdomen (marked side)', cx: 148, cy: 322, rx: 44, ry: 34, parent: 'abdomen' },
    { id: 'llq', scene: 'body', label: 'Lower left abdomen', cx: 252, cy: 322, rx: 44, ry: 34, parent: 'abdomen' },
    { id: 'abdomen', scene: 'body', label: 'Abdomen', cx: 200, cy: 290, rx: 104, ry: 120 },
    { id: 'wound', scene: 'inside', label: 'Wound edges', cx: 200, cy: 150, rx: 165, ry: 100 },
    { id: 'field', scene: 'inside', label: 'Operation area', cx: 200, cy: 150, rx: 140, ry: 85, parent: 'wound', after: 'a-retract' },
    { id: 'appendix', scene: 'inside', label: 'Appendix', cx: 228, cy: 182, rx: 52, ry: 30, parent: 'field', after: 'a-retract', until: 'a-remove' },
    { id: 'mesoappendix', scene: 'inside', label: 'Appendix blood vessels', cx: 222, cy: 128, rx: 26, ry: 28, parent: 'field', after: 'a-deliver' },
    { id: 'base', scene: 'inside', label: 'Base of the appendix', cx: 168, cy: 168, rx: 20, ry: 20, parent: 'field', after: 'a-deliver' },
  ],
  wrongSite: { zone: 'llq', message: 'Stop! That is the left side. The marked operation site is the lower RIGHT abdomen.' },
}

export const PROCEDURES: Procedure[] = [laceration, appendix]
export const procedureById = (id: Procedure['id']) => PROCEDURES.find(p => p.id === id)!
