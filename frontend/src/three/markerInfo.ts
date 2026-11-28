/**
 * Plain-language, general educational text for the anatomical selection points. Nothing here describes the
 * viewer's own body, and no point is a sensor or a measurement. Organ-backed points reuse `organInfo`.
 */
import { organInfo, type OrganId } from './anatomyOrgans'
import type { MarkerDef } from './bodyMarkers'

export interface PointInfo { summary: string; facts: string[] }

const points: Record<string, PointInfo> = {
  ear: {
    summary: 'The outer ear collects sound and guides it into the ear canal. Deeper inside, the middle and inner ear turn sound into nerve signals and also help you keep your balance.',
    facts: ['The three smallest bones in the body sit in the middle ear.', 'The inner ear’s fluid-filled canals sense head movement.'],
  },
  nose: {
    summary: 'The nose warms, moistens and filters the air you breathe in. Its lining also holds the smell receptors, which add much of what we think of as taste.',
    facts: ['Fine hairs and mucus trap dust before it reaches the lungs.', 'Air passes over curled shelves of bone called turbinates.'],
  },
  mouth: {
    summary: 'The mouth is where digestion starts: teeth break food down and saliva begins to digest starches. The lips, tongue and palate also shape the sounds of speech.',
    facts: ['Saliva glands make roughly a litre of saliva a day.', 'The tongue is a group of muscles covered with taste buds.'],
  },
  'front-neck': {
    summary: 'The front of the neck holds the voice box (larynx) and the windpipe, with the food pipe behind them. The bump of the larynx is often called the Adam’s apple.',
    facts: ['The vocal cords sit inside the larynx.', 'A flap called the epiglottis closes the airway when you swallow.'],
  },
  'upper-chest': {
    summary: 'The upper chest is the area around the top of the breastbone (sternum) and the collarbones. Behind it lie the windpipe, large blood vessels and the tops of the lungs.',
    facts: ['The top part of the breastbone is called the manubrium.', 'The collarbones join the breastbone here.'],
  },
  'rib-cage': {
    summary: 'The rib cage is a flexible frame of 12 pairs of ribs joined to the spine and, at the front, to the breastbone through cartilage. It protects the heart and lungs and moves with every breath.',
    facts: ['The lowest two pairs of ribs do not reach the front and are called floating ribs.', 'Muscles between the ribs help lift the chest when you breathe in.'],
  },
  navel: {
    summary: 'The navel (belly button) is the scar left where the umbilical cord attached before birth. It is a useful landmark for describing areas of the abdomen.',
    facts: ['It usually lies around the level of the top of the hip bones.', 'Doctors divide the abdomen into areas around it to describe where a symptom is.'],
  },
  'lower-back': {
    summary: 'The lower back is supported by the five lumbar vertebrae, the largest in the spine, together with strong back and core muscles. It carries much of the upper body’s weight.',
    facts: ['Discs between the vertebrae act as shock absorbers.', 'The kidneys sit just above this area, on either side of the spine.'],
  },
  'small-intestine': {
    summary: 'The small intestine is a long, coiled tube where most food is digested and absorbed. Enzymes from the pancreas and bile from the liver help break food down here.',
    facts: ['Has three parts: the duodenum, jejunum and ileum.', 'Its inner wall is covered with tiny finger-like villi.'],
  },
  'large-intestine': {
    summary: 'The large intestine frames the small intestine like a picture frame. It absorbs water and salts from what is left after digestion and forms stool, helped by many gut bacteria.',
    facts: ['Its main part is the colon, which crosses the upper abdomen as the transverse colon.', 'It is wider but much shorter than the small intestine.'],
  },
  shoulder: {
    summary: 'The shoulder is a ball-and-socket joint between the top of the upper arm bone (humerus) and the shoulder blade. It has the widest range of movement of any joint in the body.',
    facts: ['A group of muscles called the rotator cuff keeps the joint stable.', 'The collarbone links the shoulder to the breastbone.'],
  },
  elbow: {
    summary: 'The elbow joins the upper arm bone to the two forearm bones, the radius and the ulna. It bends and straightens the arm and lets the forearm turn the palm up or down.',
    facts: ['The “funny bone” feeling comes from a nerve passing close to the skin here.', 'The point of the elbow is part of the ulna.'],
  },
  wrist: {
    summary: 'The wrist links the forearm to the hand through eight small carpal bones. It allows the hand to bend, straighten and move from side to side.',
    facts: ['Tendons and nerves for the fingers pass through a channel called the carpal tunnel.', 'The pulse is often felt on the thumb side of the wrist.'],
  },
  hand: {
    summary: 'Each hand has 27 bones, including the carpals, five metacarpals in the palm and 14 finger bones. Many small muscles and tendons allow both strong grips and fine movements.',
    facts: ['The thumb can touch each fingertip, which makes precise gripping possible.', 'The reference model shows the palm and finger bones.'],
  },
  hip: {
    summary: 'The hip is a deep ball-and-socket joint where the head of the thigh bone (femur) sits in the pelvis. It carries the weight of the upper body when standing and walking.',
    facts: ['Strong ligaments and muscles make it one of the most stable joints.', 'The point shown is the head of the femur.'],
  },
  knee: {
    summary: 'The knee joins the thigh bone to the shin bone, with the kneecap (patella) in front. Cartilage pads called menisci and strong ligaments keep it smooth and stable.',
    facts: ['It is the largest joint in the body.', 'It mainly bends and straightens, with a little rotation.'],
  },
  calf: {
    summary: 'The calf is the back of the lower leg. Its main muscles, the gastrocnemius and soleus, join the Achilles tendon and push the body forward when walking and running.',
    facts: ['The Achilles tendon is the strongest tendon in the body.', 'Calf muscles also help pump blood back up from the legs.'],
  },
  ankle: {
    summary: 'The ankle is where the shin bone (tibia) and the fibula meet the talus bone of the foot. It lets the foot point up and down and adapt to uneven ground.',
    facts: ['The bony bumps on each side are the ends of the tibia and fibula.', 'Ligaments on the outer side are the ones most often sprained.'],
  },
  foot: {
    summary: 'Each foot has 26 bones arranged in arches that spread the body’s weight and act like springs when walking. Muscles and ligaments keep the arches in shape.',
    facts: ['The heel bone (calcaneus) is the largest bone in the foot.', 'The big toe takes much of the push-off when walking.'],
  },
}

/** Organ-backed points map to the organ group's text; paired points share one entry. */
const organBacked: Record<string, OrganId> = { brain: 'brain', eye: 'eyes', jaw: 'jaw', thyroid: 'thyroid', 'cervical-spine': 'spine',
  heart: 'heart', lungs: 'lungs', liver: 'liver', stomach: 'stomach', pancreas: 'pancreas', spleen: 'spleen', kidneys: 'kidneys', bladder: 'bladder' }

export function markerInfo(def: MarkerDef): PointInfo {
  const organ = organBacked[def.info]
  if (organ) return { summary: organInfo[organ].summary, facts: organInfo[organ].facts }
  const info = points[def.info]
  if (!info) throw new Error(`Missing information for ${def.id}`)
  return info
}
