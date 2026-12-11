# Oral cavity clinical-photograph datasets (oral cancer / OSCC / OPMD) for lesion classification and lesion location (masks, polygons, boxes)

Research date: 2026-12-10. Scope: clinical (white-light, smartphone/DSLR/intraoral-camera) photos of the mouth. Histopathology is listed only briefly. Facts marked "(secondary)" come from a community catalogue or a search-engine summary and were not confirmed on the primary page; verify before relying on them.

## Q1. Which public oral photo datasets have lesion masks, polygons or bounding boxes?

### Takeaway
Yes, location-labelled oral photo datasets now exist. The best match for the app is the Sri Lankan "Dataset of Annotated Oral Cavity Images" (Piyarathne et al., 2024): 3,000 phone photos from 714 patients, COCO polygons around both the oral cavity and each lesion, patient IDs in the file names, and every cancer case confirmed by biopsy. Its catch is the licence: it is request-only under CC BY-NC-ND 4.0. The only fully open dataset with masks under a licence that allows commercial use is OralTriD (Zenodo, CC BY 4.0, 808 images with pixel masks), but it has no cancer class (lichen planus, leukoplakia, benign ulcer). SMART-OM and CODE (India) add polygons but no licence is declared on figshare. Autooral (masks of ulcers, including cancerous ulcers) and OLDA-Bench (polygons of leukoplakia and cancerous leukoplakia) are smaller, and both are effectively non-commercial or have an unclear licence.

### Cited Findings

#### A. Sri Lanka: "Dataset of Annotated Oral Cavity Images for Oral Cancer Detection" (Piyarathne et al., Univ. Peradeniya / Univ. Aberdeen). TOP PRIORITY for a location model
- **Repository and DOI:** Zenodo record 10664056 (DOI 10.5281/zenodo.10664056), v1, published 15 Feb 2024 — [Zenodo](https://zenodo.org/records/10664056)
- **Licence and access:** **CC BY-NC-ND 4.0, restricted access by request.** A request must come from an official institutional email and include a use description (max 250 words), the PI's name and affiliation, and a link to an institutional profile. Use must be non-commercial, the original article must be cited, and **no modifications or derivatives** are allowed. Approval reportedly takes 2–3 working days — [Zenodo](https://zenodo.org/records/10664056)
- **Files:** `Images.zip`, `Annotation.json` (COCO), `Imagewise_data.csv` (image ID, category, clinical diagnosis, number of annotated regions) and `Patientwise_data.csv` (age, sex, image count per patient, binary smoking / betel quid / alcohol) — [Zenodo](https://zenodo.org/records/10664056)
- **Paper:** Piyarathne NS et al., *Oral Oncology* 156:106946 (2024), DOI 10.1016/j.oraloncology.2024.106946. The article itself is CC BY-NC-ND — [AURA full-text record](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a); [PubMed 39002299](https://pubmed.ncbi.nlm.nih.gov/39002299/)
- **Size and classes:** 3,000 images from 714 patients: OCA 129 (4.3%), OPMD 1,394 (46.5%), benign 748 (24.9%), healthy 729 (24.3%). OPMD includes OSMF, leukoplakia, erythroplakia and oral lichen planus. OCA means OSCC — [Paper full text via AURA](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Collection:** Patients, bystanders and relatives at the Dental Teaching Hospital, Peradeniya, 2022–2023; anyone with a prior malignancy was excluded. Dental surgeons took phone photos of all oral surfaces under natural light or the dental-chair light. Images are "unaltered photographs with no computational processing"; blurred or unfocused ones were removed. Minimum resolution is 1280×597 (landscape) or 654×1174 (portrait) — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **How labels were confirmed:** Two oral medicine specialists examined every participant clinically. Images were categorised by two mid-career dentists supervised by those specialists. **Histopathology confirmed 100% of OCA, 56.4% of OPMD and 15.4% of benign** cases — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Annotation:** Polygons drawn in a purpose-built tool (OASIS Annotator), one around the **oral cavity** (vermilion border) and one around **each lesion**, "as close to the visible changes as possible". Multiple lesions of the same category are annotated separately. **If lesions of different categories are present, only the lesion matching the image's category is annotated.** Distributed as COCO JSON — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Patient IDs:** File names follow `z_xxx_yy.jpg`, where `z_xxx` is a unique patient ID and `yy` is the image ID, so splits can be made per patient — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Stated limitation:** A single (Sri Lankan) population — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)

#### B. OralTriD: "A Clinical Image Dataset for AI-Based Segmentation of Three Oral Diseases" (Cheng, Li, Wang et al.)
- **Repository and licence:** Zenodo 15702341 (DOI 10.5281/zenodo.15702341), v2, published 30 May 2025. **CC BY 4.0, open access.** One file, `OralTriD.zip`, 2.9 GB, md5 9a8f9953a6056a071db8f9caa0ae2536 — [Zenodo](https://zenodo.org/records/15702341)
- **Content:** 808 high-resolution clinical images of oral lichen planus, oral leukoplakia and oral benign ulcers, described as "balanced". Per-class counts are not on the page — [Zenodo](https://zenodo.org/records/15702341)
- **Annotation:** Pixel-level lesion segmentation masks plus diagnostic labels, made by "board-certified dental specialists"; three annotators are listed by role. The page does not say whether diagnoses were confirmed by biopsy — [Zenodo](https://zenodo.org/records/15702341)
- **Patients:** About 350 patients with 1–6 images each; patient grouping needs an audit (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Baseline:** Five deep-learning models were benchmarked. The best segmentation **Dice was 0.7947**; classification accuracy was 96.0% — [Zenodo](https://zenodo.org/records/15702341)
- **No cancer class:** OSCC is not included — [Zenodo](https://zenodo.org/records/15702341)

#### C. SMART-OM: "A SMARTphone based expert annotated dataset of Oral Mucosa images" (Ragas Dental College, Chennai, India)
- **Repository:** figshare DOI 10.6084/m9.figshare.31341790.v1, published 18 Feb 2026. One file, `SMART-OM.zip` (~1.01 GB). **figshare metadata lists no licence (null).** The preprint was posted under CC BY 4.0, but that is the article's licence, not necessarily the data's — [figshare API record](https://api.figshare.com/v2/articles/31341790); [Research Square preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Paper:** "A Smartphone-based Comprehensive Dataset of Annotated Oral Cavity Images for Enhanced Oral Disease Diagnosis," *Scientific Data* (2026), article s41597-026-06954-5 — [Nature/Sci Data](https://www.nature.com/articles/s41597-026-06954-5)
- **Size:** 2,469 RGB images from **331 subjects**, taken with Android and iOS phones across eight sites: dorsal and ventral tongue, left and right buccal mucosa, upper and lower lip, upper and lower arch. 151 subjects had lesions; 180 had none — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Per-class images:** Normal 2,145, variation from normal 179, OPMD 125, oral cancer 20. Cancer images by site: ventral tongue 9, right buccal 4, left buccal 2, lower lip 1, upper arch 2, lower arch 2 — [Preprint Table 2](https://www.researchsquare.com/article/rs-7828390/v1)
- **OPMD subtypes:** Homogeneous and non-homogeneous leukoplakia, erythroplakia, erythro-leukoplakia, OSMF, lichen planus, lichenoid lesions, PVL and speckled leukoplakia — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Recruitment and biopsy:** Subjects came from a door-to-door survey in Ranipet district and dental camps in Chennai, May–Oct 2024. A punch biopsy was done "when appropriate". The oral cancer class is described as "clinically and histologically diagnosed" — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1); [figshare](https://api.figshare.com/v2/articles/31341790)
- **Annotation:** **Polygons** in VGG Image Annotator v3.0.13, by two expert annotators, stored as JSON. There are four levels: unannotated, region, full and lesion annotation. As in the Sri Lankan set, only the lesion matching the image's category is annotated. Inter-annotator Cohen's κ was about 0.90, but only for a normal-vs-abnormal call on 100 images; disagreements went to a third and fourth reviewer — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Annotation counts:** The *Scientific Data* version reports 7,731 items: 2,469 regional, 2,469 full, **324 lesion annotations** and 2,469 unannotated images (secondary, from search snippet) — [Sci Data](https://www.nature.com/articles/s41597-026-06954-5)
- **Patient key:** Metadata (age, sex, diagnosis, smoking, smokeless tobacco, alcohol, areca nut) is linked by SMITA_ID. File names `A_B_C.JPG` start with an anonymised patient ID `A` — [figshare](https://api.figshare.com/v2/articles/31341790); [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Stated limitation:** "Limited representation of oral cancer cases" — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)

#### D. CODE: "Comprehensive Oral mucosa Database with Explanations" (same Chennai group)
- **Repository:** figshare DOI 10.6084/m9.figshare.30550889.v5, published 13 Apr 2026 (v5). The five version ZIPs total ~17.3 GB; v5 alone is 6.61 GB. **Licence: not specified (null)** — [figshare API record](https://api.figshare.com/v2/articles/30550889)
- **Collection:** 704 prospectively recruited participants, photographed with mobile phones at eight intraoral sites. It is an ICMR-funded hub-and-spoke study with Ragas Dental College as the hub. Its acquisition protocol is the same as SMART-OM's — [figshare](https://api.figshare.com/v2/articles/30550889)
- **Annotation and labels:** Classes are normal, variation from normal, OPMD (same subtypes as SMART-OM) and oral cancer. Cancer is "histopathologically confirmed squamous cell carcinoma". Annotation is VIA v3.0.13 **polygons** (JSON) by oral pathologists and public-health dentists — [figshare](https://api.figshare.com/v2/articles/30550889)
- **Class balance:** 5,566 images, of which 5,386 are normal, 10 OPMD and 7 OSCC. This suits normal-mucosa or anomaly detection, not cancer accuracy, and may overlap with SMART-OM (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)

#### E. Autooral: oral ulcer segmentation dataset (Jiang et al., *Scientific Reports* 2024)
- **Citation:** Jiang C, Wu R, Liu Y, Wang Y, Chang Q, Liang P, Fan Y, "A high-order focus interaction model and oral ulcer dataset for oral ulcer segmentation," *Sci Rep* 14:20085 (2024) — [GitHub repo](https://github.com/wurenkai/HF-UNet-and-Autooral-dataset)
- **Download and licence:** A Google Drive link in the README. The code is MIT; **no dataset licence is stated in the repo**. A Papers-with-Code mirror lists CC-BY-NC (secondary) — [GitHub](https://github.com/wurenkai/HF-UNet-and-Autooral-dataset); [paperswithcode listing](https://paperswithcode2.com/dataset/10515)
- **Content:** 420 images after cropping, 256×256, with 8-bit masks, annotated by three dentists. There are 5 classes: cancerous ulcers, traumatic ulcers / blood blisters, herpes-like aphthous, mild aphthous and severe aphthous (ratio about 9:9:15:18:22) (secondary) — [Sci Rep PDF](https://rcastoragev2.blob.core.windows.net/84a085e5760d56825cb682923a20bac2/41598_2024_Article_69125.PMC11362486.pdf)
- **Patients:** About 80 (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)

#### F. OLDA-Bench: oral leukoplakia progression (Hugging Face, gated)
- **Repository and access:** `gy-chen/OLDA-Bench-Dataset`, 86.2 MB, 1K–10K images. **Gated** and manually reviewed; granted only for academic, non-commercial research, even though the licence field says apache-2.0 — [Hugging Face](https://huggingface.co/datasets/gy-chen/OLDA-Bench-Dataset)
- **Labels and format:** Leukoplakia and Leukoplakia-Cancer. **Polygon (instance) annotations** as one Labelme JSON per image. Splits are `Public_all_train`, `PPT_valid` and `Clinical_test` (external). Annotator details and histology are not stated — [Hugging Face](https://huggingface.co/datasets/gy-chen/OLDA-Bench-Dataset)
- **Paper:** Feng L, Chen G, et al., "An Interpretable AI System for Oral Leukoplakia Progression: From Early Screening to Lesion Delineation," *npj Digital Medicine* 9:833 (2026), DOI 10.1038/s41746-026-02859-0 — [Hugging Face](https://huggingface.co/datasets/gy-chen/OLDA-Bench-Dataset)

#### G. Cairo University: "An Annotated Clinical Image Dataset for Deep Learning-Based Classification of Oral Lesions" (Noran Ayman)
- **Repository:** Zenodo 14571990, published 29 Dec 2024; a newer version exists. Files are `normal.zip`, `Low.zip` and `High.zip`, about 23.9 GB in total — [Zenodo](https://zenodo.org/records/14571990)
- **Licence conflict:** The record says **CC BY 4.0**, but the files are **restricted, by request**. Requests need an institutional email and PI details, and the terms state non-commercial use, no modification and no redistribution. That contradicts CC BY 4.0, so clarify with the authors — [Zenodo](https://zenodo.org/records/14571990)
- **Content:** 9,201 intraoral images from phones and a DSLR: normal 4,405, low risk of malignant transformation 2,314, high risk 2,482. The page states "solely original images, without any augmented photos". Patient count and biopsy confirmation are not stated — [Zenodo](https://zenodo.org/records/14571990)
- **Annotation:** Made with LabelMe (JSON) by Oral Medicine specialists. Whether these are polygons or rectangles is not stated — [Zenodo](https://zenodo.org/records/14571990)
- **Paper:** Ayman N et al., *Br Dent J* (2025), DOI 10.1038/s41415-025-9007-6 — [Zenodo](https://zenodo.org/records/14571990)

#### H. MODID: "In-vivo non-contact multispectral oral disease image dataset with segmentation" (IIT Madras, India). Multispectral, not RGB phone photos
- **Paper:** Chand S et al., *Scientific Data* 11:1298 (28 Nov 2024), DOI 10.1038/s41597-024-04099-x — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/)
- **Content:** 243 snapshot multispectral images (16 bands, 460–600 nm, 270×510 px) from 91 participants. Participants / images: healthy 15/35, smoker 8/26, **OSMF 28/89, leukoplakia 16/39, OSCC 24/54** — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/)
- **Masks:** **Binary masks** drawn in Label Studio by experienced professionals, extending 1–2 mm beyond the visible lesion — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/)
- **Diagnosis:** Histopathology for *some* OSCC cases; clinical diagnosis for the rest — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/)
- **Availability:** Data on Dryad, doi:10.5061/dryad.nvx0k6dxw; code on Zenodo 13293985. The article is CC BY 4.0; the dataset licence is not stated on the article page — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/)

#### I. MeMoSA dataset (Cancer Research Malaysia and partners): the largest, request-access, location annotations unconfirmed
- **Paper:** "MeMoSA dataset: A multi-country collection of over 30,000 oral mucosa images with clinically labelled lesions," *Scientific Data* (2026), s41597-026-06998-7 — [Sci Data](https://www.nature.com/articles/s41597-026-06998-7); [Springer Nature blog, 16 Jul 2026](https://communities.springernature.com/posts/bridging-the-data-gap-for-ai-in-oral-cancer-detection-the-memosa-30000-dataset)
- **Size and origin:** 30,039 images from 6,426 adults, 2015–2024, from Malaysia, India, Indonesia, Sri Lanka and Nepal; 17,775 images come from village screening in Malaysia. Expert reviewers validated the raw clinical diagnoses, and there are 165 unique diagnoses (secondary: search-result summary of the paper) — [Sci Data](https://www.nature.com/articles/s41597-026-06998-7)
- **Capture:** Phone photos taken by dentists, volunteers, coordinators and sometimes patients — [blog](https://communities.springernature.com/posts/bridging-the-data-gap-for-ai-in-oral-cancer-detection-the-memosa-30000-dataset)
- **Access:** Through the MeMoSA Workbench (https://workbench.memosa.my). An approved account and data-use request are reported to be needed, with licences differing by contributing collection (secondary) — [blog](https://communities.springernature.com/posts/bridging-the-data-gap-for-ai-in-oral-cancer-detection-the-memosa-30000-dataset); [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Earlier subset:** A 2,474-image MeMoSA repository had 800 images annotated (lesions marked) by seven oral medicine specialists. Public availability is unconfirmed — [Welikala et al. AAM, Kingston eprints](https://eprints.kingston.ac.uk/id/eprint/51746/7/Welikala-R-51746-AAM.pdf)

#### J. Lower-confidence or unverified location datasets (verify before use)
- **PhotoMOCI** (Kaggle, DOI 10.34740/KAGGLE/DS/6080111): the Kaggle page title "PhotoMOCI Dataset" was confirmed, but no other primary detail was retrievable. The catalogue describes 700 photos with 730 lesions, COCO polygons, histopathology-grounded labels, aphthous / traumatic / neoplastic classes, one image per patient, a 490/105/105 split and a licence "to be confirmed" (secondary) — [Kaggle DOI](https://doi.org/10.34740/KAGGLE/DS/6080111); [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **"Annotated Clinical Image Dataset for AI Classification of Malignant and Potentially Malignant Oral Lesions":** listed in another GitHub catalogue as having bounding boxes around lesions and oral regions. Source, licence and availability were not verified — [sergiouribe/dental_datasets_itu](https://github.com/sergiouribe/dental_datasets_itu/blob/main/AI_Dental_Datasets_List.md)
- **SMART/SMITA "evolving release"** on Zenodo 16313710: contents and licence not stated, and it may overlap with SMART-OM (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **COLLECT** (DOI 10.5683/SP3/KXYCNY, CC BY-NC-ND 4.0): 600 counterfactually edited files from 40 base photos (aphthous ulcer, geographic tongue, hairy tongue, OSCC). It is an explainability benchmark and derivative data, not for training a localiser (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **"Photorealistic Synthesis of Oral Lichen Planus Lesions"** (Mendeley fgjd95tcr8): synthetic images; the authors say full clinical data cannot be released for ethics reasons — [Mendeley](https://data.mendeley.com/datasets/fgjd95tcr8)

#### K. Histopathology (not photos), short list
- **NDB-UFES** (Brazil), *Data in Brief* 48:109128 (2023): 237 H&E images (leukoplakia with dysplasia 89, without dysplasia 57, OSCC 91) from 77 lesions in 69 patients, plus 3,763 patches. Two or three oral pathologists reached the diagnosis by consensus. Hosted at Mendeley bbmmm4wgr8. **Note: it is histopathology, not clinical photos** — [PMC10139872](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10139872/); [Mendeley](https://data.mendeley.com/datasets/bbmmm4wgr8)
- **Multi-OSCC:** 1,325 OSCC patients with 6 images each at 200×, 400× and 1000×, labelled for six clinical tasks. Released on GitHub (guanjinquan/OSCC-PathologyImageDataset). Top AUCs: recurrence 94.72%, differentiation 81.23% — [arXiv 2507.16360](https://arxiv.org/abs/2507.16360v1)
- **Other histopathology sets** (secondary): OCDC (Mendeley 9bsc36jyrt; 1,020 pixel-annotated patches from 15 WSIs), Rahman Oral Histopathology (Mendeley ftmp4cvtmb; 1,224 images, 230 patients), ORCHID (Zenodo 12636426; about 300k patches covering normal, OSMF and OSCC grades), TIPHE (85 OSCC WSIs, CC BY 4.0) and Alexandria OSCC (Mendeley 7m9zkcx539) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Chaudhary et al.:** "High-resolution AI image dataset for diagnosing oral submucous fibrosis and squamous cell carcinoma," *Sci Data* 11:1050 (2024). Cited by SMART-OM in its discussion of histopathology datasets — [SMART-OM preprint references](https://www.researchsquare.com/article/rs-7828390/v1)

### Inferences
- **Download next: the Sri Lankan Zenodo 10664056 set.** It is the only verified set with all of the following:
  - cancer (100% biopsy-proven) and OPMD
  - lesion polygons and an oral-cavity polygon (useful for an ROI or "is this a mouth" gate)
  - patient IDs in the file names
  - 714 patients
- **Licence limits on the Sri Lankan set.** CC BY-NC-ND plus the request terms mean:
  - The model must be used only non-commercially.
  - Converted masks and data derivatives cannot be redistributed.
  - Distributing trained weights in a commercial product is legally doubtful.
  - The app's legal or commercial status should be checked before using it in production.
- **OralTriD is the cleanest legal option.** It is CC BY 4.0 with open download and masks, so it works for a "lesion vs non-lesion mucosa" segmentation model or as a pretraining stage. It cannot teach a cancer-specific localiser because it has no OSCC.
- **SMART-OM and CODE look attractive but carry legal risk.** They have polygons, eight-site anatomy labels and histology-confirmed cancer, but figshare shows no licence. Without one, default copyright applies, so treat them as "ask the authors" until a licence is confirmed. They also have very few cancer images (20 in SMART-OM).
- **Combining with the existing classifier.** A practical route is to train a lesion segmenter on the Sri Lankan polygons, add OralTriD masks for more lesion diversity, and keep the existing Mendeley classifier only as a secondary benign/malignant head.

### Gaps
- **Primary-page details not retrieved:**
  - OralTriD's companion paper, per-class counts, patient IDs and biopsy status
  - PhotoMOCI's primary details and licence
  - whether MeMoSA ships lesion boxes or polygons
  - the dataset licence for MODID on Dryad (Dryad normally uses CC0, but this was not confirmed here)
  - the final licence of SMART-OM in the published *Sci Data* paper (nature.com redirected to a login page)
- **ORCA:** not verified in this session. I believe it is a histopathology dataset (OSCC whole-slide images), not photos, but no source was retrieved.
- **Datasets named in the brief but not found:** no public dataset called "MOLD", "OralNet" or "OCI" with oral-photo location labels turned up. "Smartphone-based oral cancer" data from India (Song et al., 2,350 images; Talwar et al.) and China (Fu et al., 44,409 images) are described as **not publicly available** — [SMART-OM preprint](https://www.researchsquare.com/article/rs-7828390/v1); [Piyarathne paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **No OSMF-specific RGB photo dataset with masks was found.** OSMF appears inside the Sri Lankan OPMD class, SMART-OM, CODE and MODID (multispectral).

## Q2. Classification datasets with histopathology-verified labels and patient IDs (to avoid leakage)

### Takeaway
No public oral-photo dataset is fully biopsy-verified. The best partial verification is the Sri Lankan set (100% of OCA, 56.4% of OPMD and 15.4% of benign cases histology-confirmed; patient ID in each file name). SMART-OM and CODE say their cancer class is histologically confirmed and both carry patient IDs. The app's current Mendeley "Oral Images Dataset" has **no patient IDs, no stated diagnostic method and ships augmented copies alongside the originals**.

### Cited Findings
- **Sri Lanka (Piyarathne):** all cases were clinically diagnosed by oral medicine specialists. Histopathology confirmed 100% of OCA, 56.4% of OPMD and 15.4% of benign cases; biopsy was incisional, "where indicated". The `z_xxx` patient ID is in each file name, and `Patientwise_data.csv` gives the image count per patient — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a); [Zenodo](https://zenodo.org/records/10664056)
- **SMART-OM:** the cancer class is "clinically and histologically diagnosed". The patient ID is the first field of each file name, and metadata is linked by SMITA_ID — [figshare](https://api.figshare.com/v2/articles/31341790); [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **CODE:** the cancer class is "histopathologically confirmed SCC"; there are 704 participants with Excel metadata — [figshare](https://api.figshare.com/v2/articles/30550889)
- **BMIOCD** (Bangladesh Multi-Institution Oral Cancer Dataset):
  - **Repository and licence:** Mendeley x4rkbb9zbk v1, published 29 Sep 2026, **CC BY 4.0, open**. One file, `Dataset 1.zip`, 119.4 MB (SHA-256 33434c55…3d1a61) — [Mendeley API](https://data.mendeley.com/public-api/datasets/x4rkbb9zbk)
  - **Content:** 800 retrospectively collected photos (330 cancer, 470 non-cancer: ulcers, benign tumours, cysts, healthy mucosa) from four sites in Dhaka, Khulna, Jashore and Jhenaidah — [Mendeley API](https://data.mendeley.com/public-api/datasets/x4rkbb9zbk)
  - **Labels:** cancer is described only as "clinically confirmed". Patient count, annotation type and labeller are not stated. It links an IEEE paper (document 10499560) — [Mendeley API](https://data.mendeley.com/public-api/datasets/x4rkbb9zbk)
- **Cairo:** 9,201 images in 3 risk classes; biopsy status and patient count are not stated; access is restricted — [Zenodo](https://zenodo.org/records/14571990)
- **MeMoSA:** expert-validated clinical diagnoses with patient- and lesion-level metadata. Histopathology coverage was not confirmed (secondary) — [Sci Data](https://www.nature.com/articles/s41597-026-06998-7)
- **Mendeley "Oral Images Dataset" (Chandrashekar et al., the app's current source):**
  - **Release:** DOI 10.17632/mhjyrn35p4.2. Images come from mobile and intraoral cameras at hospitals and colleges in Karnataka — [Mendeley API](https://data.mendeley.com/public-api/datasets/mhjyrn35p4)
  - **Originals vs augmented:** **only 323 originals (165 benign, 158 malignant)**. The rest is an "augmented data" folder made by flipping, rotation and resizing, with numbered JPEGs (e.g. `1.jpg`…`1050.jpg`) reused across folders — [Mendeley API](https://data.mendeley.com/public-api/datasets/mhjyrn35p4)
  - **Missing metadata:** how diagnoses were made and any patient information are not stated — [Mendeley API](https://data.mendeley.com/public-api/datasets/mhjyrn35p4)
  - **Licence:** the brief states CC BY 4.0 (not shown in the API text I read) — [Mendeley API](https://data.mendeley.com/public-api/datasets/mhjyrn35p4)

### Inferences
- **Labels to trust in the Sri Lankan set.** For a classifier with trustworthy labels, use OCA (fully biopsy-proven) against "biopsy-confirmed OPMD" (the 56.4% subset, if `Imagewise_data.csv` flags it; the paper says histopathological diagnosis is recorded "where applicable"). Treat the clinically-only OPMD and benign labels as weaker.
- **Split by patient.** With about 4.2 images per patient (3,000 / 714) in the Sri Lankan set, and up to 8 site images per subject in SMART-OM, per-image random splits would leak. Use patient-grouped splits (e.g. GroupKFold on `z_xxx` or SMART-OM's `A`).

### Gaps
- Whether `Imagewise_data.csv` (Sri Lanka) has an explicit per-image histopathology flag was not verified; the paper says the clinical diagnosis is recorded there.
- BMIOCD's patient IDs, labeller and annotation format are unknown, and its overlap with its 2024 IEEE paper's data is unverified.

## Q3. Known data problems (duplicates/augmentation, web-scraping, patient leakage, label noise)

### Takeaway
The app's current dataset is exposed to augmentation leakage: the Mendeley release mixes 323 originals with flipped and rotated derivatives, with no patient IDs. The location datasets carry systematic **missing-label noise**, because only the lesion matching an image's category is outlined. Several sets are heavily imbalanced, and the Kaggle lips/tongue set is tiny and of unclear provenance.

### Cited Findings
- **Mendeley "Oral Images Dataset" (augmented copies):** only 323 originals, plus augmented copies from flipping, rotation and resizing in the same release. File names repeat across folders. There are no patient identifiers — [Mendeley API](https://data.mendeley.com/public-api/datasets/mhjyrn35p4)
- **Same dataset (no patient grouping):** "323 primary images plus augmented derivatives… Patient grouping needs verification" (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Kaggle "Oral Cancer (Lips and Tongue) images"** (S. Barot, 2020): 131 images (87 cancerous, 44 non-cancerous) of lips and tongue only, said to come from ENT hospitals in India. A 2022 *Oral Oncology* review (Sengupta et al.) called it the only public oral cancer image set it found and unsuitable for generalisation — [Piyarathne paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a); [SMART-OM preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Same Kaggle set (provenance):** a catalogue keeps it only as a "provenance-warning record" that "should not support clinical claims" (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Selective annotation (Sri Lanka):** "In the presence of multiple lesions of different categories, only the lesion of the category assigned to the image was annotated" — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Selective annotation (SMART-OM):** the same rule applies; for example, in a "homogeneous leukoplakia" image only that lesion is annotated — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Imbalance (Sri Lanka):** OCA is only 129 of 3,000 images (4.3%) — [Paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Imbalance (SMART-OM):** 2,145 of 2,469 images (86.9%) are normal and only 20 are cancer — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Imbalance (CODE):** about 5,386 of 5,566 images are normal (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Possible overlap between releases:**
  - CODE and SMART-OM come from the same group and protocol — [figshare CODE](https://api.figshare.com/v2/articles/30550889)
  - BMIOCD is linked to a 2024 IEEE paper (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)
- **Mask style (MODID):** masks deliberately extend 1–2 mm beyond the visible lesion. This is a systematic difference from the "as close as possible" polygons of the Sri Lankan set — [PMC11604672](https://pmc.ncbi.nlm.nih.gov/articles/PMC11604672/); [Piyarathne paper](https://aura.abdn.ac.uk/items/d215f682-e9dd-47d3-995e-190e2a99868a)
- **Weak inter-annotator evidence (SMART-OM):** agreement was reported only as κ about 0.90 for normal vs abnormal on 100 images. No agreement on lesion polygons (e.g. Dice between annotators) is reported — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **Patient grouping (OralTriD):** 1–6 images per patient, and patient grouping "needs audit" (secondary) — [dr-lamia catalogue](https://github.com/dr-lamia/oral-medicine-ai-datasets)

### Inferences
- **Reported accuracy is probably inflated.** The app's ~85% ResNet-18 accuracy on a 48-image test split is likely optimistic if any training image and test image are flips or rotations of the same original, or the same patient. Rebuild the split from the 323 originals only, deduplicate them with perceptual hashing (pHash) across folders, and treat the result as an upper bound because patient grouping is unknown.
- **Do not train detectors with unannotated lesions as background.** For Sri Lankan and SMART-OM images, unannotated lesions of other categories would be wrongly learned as background. Either restrict detection training and metrics to the labelled category, or use the oral-cavity polygon only as an ROI and tolerate false positives.
- **Compare across datasets with care.** Differences in mask style (MODID's 1–2 mm margin versus tight polygons) mean Dice scores are not comparable across datasets.

### Gaps
- No independent audit (pHash or near-duplicate study) of the Sri Lankan, Cairo or OralTriD releases was found.
- No published inter-annotator Dice for any oral lesion polygon dataset was found.

## Q4. Published benchmark results (segmentation Dice/IoU, detection mAP, classification accuracy/AUC)

### Takeaway
Reported oral lesion segmentation Dice clusters around **0.79–0.80**: OralTriD 0.7947, Autooral HF-UNet about 0.80, and TopoFormer 0.801 on an OPMD set. Patient-level screening on the Sri Lankan set reaches **AUROC 0.919** (OraRefer). No standard detection mAP benchmark was found for any of these datasets.

### Cited Findings
- **OraRefer** (arXiv 2611.08360, Nov 2026), using 3,000 photos from 714 patients (the Sri Lankan dataset): segmentation-guided fusion of several photos per patient. **Patient-level AUROC 0.919**. At a 90% sensitivity target it caught 95% of patients with OPMD or cancer, missed 3 of 61 cancer patients, and had specificity 0.610 — [arXiv](https://arxiv.org/abs/2611.08360)
- **TopoFormer** (topology-aware self-attention network for OPMD image segmentation; Chinese-language journal): **DSC 0.801, mIoU 71.1%, mPA 82.31%** on the test set, compared against U-Net, DeepLabV3+ and SegFormer. That it used the Sri Lankan dataset comes from a search summary and is not confirmed — [PubMed 41786522](https://pubmed.ncbi.nlm.nih.gov/41786522/)
- **U-Net vs QCNN:** a paper reports a U-Net with 95.02% segmentation *accuracy* (pixel accuracy, not Dice) against 74.5% for a quantum CNN (QCNN) on oral mucosal lesions (secondary; the dataset link is from a search summary) — [Semantic Scholar](https://www.semanticscholar.org/paper/Interpretable-Analysis-of-Oral-Mucosal-Lesions-and-A.-Sibi/1cea51f6257d412048bc259df03e866fa47e59fb)
- **2,271-image subset:** a later paper describes the Sri Lankan set as 2,271 photos from 623 patients (secondary) — [search summary via Semantic Scholar / PubMed results](https://pubmed.ncbi.nlm.nih.gov/41786522/)
- **OralTriD:** best of five models reached **Dice 0.7947**; classification accuracy 96.0% — [Zenodo](https://zenodo.org/records/15702341)
- **Autooral:** HF-UNet **DSC about 0.80** (0.7972 per a benchmark listing) (secondary) — [paperswithcode listing](https://paperswithcode2.com/dataset/10515); [Sci Rep PDF](https://rcastoragev2.blob.core.windows.net/84a085e5760d56825cb682923a20bac2/41598_2024_Article_69125.PMC11362486.pdf)
- **SMART-OM technical validation:**
  - **Models:** ResNet18, VGG, EfficientNet and ViT, with 5-fold cross-validation — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1); code at [GitHub](https://github.com/Anwesh2000/SMART_OM_Dataset_Technical_Validation)
  - **Accuracy:** best binary (normal vs abnormal) test accuracy **90.89%**; best 4-class accuracy **89.07%** — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
  - **Bias:** the authors note the models identify healthy cases better than abnormal ones because of class imbalance — [Preprint](https://www.researchsquare.com/article/rs-7828390/v1)
- **OLDA-Bench:** OLDANet-D classifier **91.1%** internal-test accuracy and **90.5%** on an independent 193-case clinical evaluation; no segmentation metric on the dataset page — [Hugging Face](https://huggingface.co/datasets/gy-chen/OLDA-Bench-Dataset)
- **Diffusion inpainting augmentation** (Lee, Kim, Lee; arXiv 2508.06151, unnamed multi-source compilation): classification accuracy **0.97**; detection "accuracy" **0.85**. Neither is a standard mAP — [arXiv](https://arxiv.org/abs/2508.06151)
- **IEEE Access paper (results not retrieved):** "Multimodal Deep CNN Pipeline for AI-Assisted Early Detection of Oral Cancer," DOI 10.1109/ACCESS.2024.3454338. It is the Sri Lankan authors' own benchmark paper — [Zenodo related works](https://zenodo.org/records/10664056)

### Inferences
- **The 2,271-image subset.** The "2,271 photos / 623 patients" figure equals OCA + OPMD + benign (129 + 1,394 + 748 = 2,271), so that study probably dropped the healthy images. This is arithmetic inference, not confirmed.
- **SMART-OM accuracy is barely above chance-level guessing.** Its 89–91% accuracy is only slightly above the 86.9% that "always predict normal" would score. Prefer per-class sensitivity or AUC when comparing to the app's model.
- **Realistic Dice target.** A Dice of about 0.75–0.80 on held-out patients is the realistic published ceiling for oral lesion masks today; the app's first location model should be judged against that.

### Gaps
- No detection mAP (COCO-style) benchmark on the Sri Lankan polygons, SMART-OM or Cairo was found.
- Full-text numbers for TopoFormer's U-Net baseline, the IEEE Access multimodal pipeline and the BMIOCD IEEE paper were not retrieved.
- Benchmarks on MeMoSA-30000 were not found.
