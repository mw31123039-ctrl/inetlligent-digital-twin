# Public breast ultrasound datasets for classification and lesion segmentation (as of Dec 2026)

Context: the app already has BUSI (780 images, masks; current seg model has test Dice ~0.75 with ~18% of test images below Dice 0.5) and BUS-BRA (1,875 images, biopsy-proven, masks; used so far only for classifier evaluation). The classifier is a 3-class EfficientNetV2-S.

Method note: PMC/PubMed, nature.com, the TCIA collection page and the MMU repository blocked automated fetches (captcha, redirect or 403/ECONNREFUSED). Some facts below therefore come from search-engine summaries of those pages, and are marked as such. Open the primary pages before acting on licence terms.

## Q1. Which other datasets have masks and/or biopsy-confirmed labels? (fact sheet per dataset)

### Takeaway
The best-documented, freely downloadable 2D additions with masks and permissive licences are BrEaST (TCIA, 256 images, CC BY 4.0, BI-RADS lexicon and histopathology) and BUS-UCLM (Mendeley, 683 images from 38 patients, CC BY 4.0). BUSI_WHU (Mendeley, 927 images, CC BY 4.0) is a large segmentation-oriented addition, but its masks and its label verification are unconfirmed. UDIAT Dataset B (163 images) needs a signed licence agreement. TDSC-ABUS is 3D automated ultrasound and needs challenge approval. GDPH&SYSUCC (2,405 images) is classification-only. OASBUD is raw RF data. BUSIS (562 images) has the strongest annotation protocol (4 radiologists), but its access terms are unconfirmed.

### Cited Findings

**BrEaST / "Breast-Lesions-USG" (Pawłowska et al., Scientific Data 2024, Poland, IPPT PAN)**
- An expert-annotated set of 256 breast ultrasound scans from 256 adult female patients: 154 benign, 98 malignant and 4 normal. It reports 197 biopsies and 98 breast cancers. — [Search summary of Sci Data paper / DOAJ](https://doaj.org/article/bc7e6e1f14e2400abe5b8e6fcc74beb2); [PMC10830496](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10830496/); [PubMed 38297002](https://www.pubmed.gov/38297002/)
- Annotation: one radiologist experienced in breast ultrasound annotated each scan. Each tumour has a freehand outline and labels from the BI-RADS features and lexicon. Biopsied patients have a histopathological classification. All cases were confirmed by follow-up care or by a core-needle biopsy result. — [Search summary of PMC10830496](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10830496/)
- Licence: "made publicly available with the CC-BY 4.0 license". It is available on TCIA (collection "Breast-Lesions-USG") and on a dedicated webpage. Paper DOI: 10.1038/s41597-024-02984-z. — [DOAJ record](https://doaj.org/article/bc7e6e1f14e2400abe5b8e6fcc74beb2); [PMC10830496](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10830496/)
- Conflicting signal: a comparison table in the paper's PDF has a licence cell reading "non-commercial research; sign release agreement via email". The extracted table text is garbled, so it is unclear which dataset that row describes; it is probably another dataset in the comparison, not BrEaST. — [IPPT PAN PDF of the paper](https://www.ippt.pan.pl/repository/open/o8782.pdf)
- Authors' stated limitations: few cases for some diagnoses, and few normal cases. — [Search summary of PMC10830496](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10830496/)
- Used in other work as 252 lesion images (154 benign + 98 malignant), with the 4 normal images excluded. — [Zhang, Moradi, Saha, arXiv 2511.15968](https://arxiv.org/html/2511.15968v1); [Schmidt & Overhoff, arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)

**BUS-BRA (Gómez-Flores, Gregorio-Calas, Pereira, Medical Physics 51:3110–3123, 2024; INCA, Rio de Janeiro, Brazil)**
- 1,875 anonymised images from 1,064 female patients, acquired on four ultrasound scanners. The tumours are biopsy-proven: 722 benign and 342 malignant cases (counted per patient). BI-RADS categories 2, 3, 4 and 5 are included; category 1 is not. — [Search summary of Zenodo / Med Phys abstract](https://zenodo.org/record/7730708)
- Zenodo record 7730708: licence **CC BY 4.0**; one file, BUSBRA.zip, 133.9 MB (md5 1f8b2be6476d58fc97bfb5e5a1ea9bab). It includes ground-truth delineations that separate tumoural from normal regions, as PNG images plus CSV metadata. Users must cite DOI 10.1002/mp.16812. Code: github.com/wgomezf/BUS-BRA. — [Zenodo 7730708](https://zenodo.org/record/7730708)
- A second Zenodo record (7730709) is titled "BUS-BRA: A breast ultrasound dataset with BI-RADS categories" and cites the paper as "in revision". It appears to be the earlier or concept record. — [Zenodo 7730709](https://zenodo.org/records/7730709)
- Note: BUS-BRA is a Brazilian dataset. It is not from Thammasat University (see RODTOOK below).

**BUS-UCLM (Vallez, Bueno, Deniz, Rienda, Pastor; Univ. Castilla-La Mancha and Hospital General de Ciudad Real, Spain)**
- 683 images from 38 patients: 174 benign, 90 malignant and 419 normal. Acquired on a Siemens ACUSON S2000 in 2022–2023. — [Mendeley Data v3](https://data.mendeley.com/datasets/7fvgj4jsp7/3)
- Masks are RGB files: green marks benign lesions, red marks malignant lesions and black marks background or normal tissue. Masks were drawn by "expert radiologists". Biopsy confirmation is not stated. — [Mendeley Data v3](https://data.mendeley.com/datasets/7fvgj4jsp7/3)
- Licence **CC BY 4.0**. Version history: v1 (26 Feb 2024), v2 (12 Nov 2024), v3 (27 Jan 2025, DOI 10.17632/7fvgj4jsp7.3). No journal article is linked to it. — [Mendeley Data](https://data.mendeley.com/datasets/7fvgj4jsp7); [search results listing the versions](https://data.mendeley.com/datasets/7fvgj4jsp7/2)
- One external evaluation used 117 lesion images (81 benign, 36 malignant), after excluding normal images and images with "additional features". — [arXiv 2511.15968](https://arxiv.org/html/2511.15968v1)

**UDIAT "Dataset B" (Yap et al., IEEE JBHI 2017; UDIAT Centre Diagnostic, Parc Taulí, Sabadell, Spain)**
- 163 images: 110 benign and 53 malignant, acquired on a Siemens ACUSON Sequoia C512. Lesions were delineated by an experienced radiologist. — [Search summary citing arXiv 2304.06662 and others](https://arxiv.org/pdf/2304.06662)
- Access: complete the licence agreement (PDF), submit it from an institutional email address through the online form, and wait up to 10 working days for approval. The landing page states no usage restrictions; those are in the agreement PDF, which was not read. Required citation: Yap et al., "Automated Breast Ultrasound Lesions Detection using Convolutional Neural Networks", IEEE JBHI, doi 10.1109/JBHI.2017.2731873. — [MMU dataset page](https://helward.mmu.ac.uk/STAFF/m.yap/dataset.php)
- The BUS-Set README also says "a licensing agreement will need to be signed" for UDIAT. — [BUS-Set GitHub](https://github.com/corcor27/BUS-Set)
- Naming trap: some papers call this 163-image set "BUSIS", which is a different dataset from the 562-image BUSIS benchmark. — [Search summary of PINN-EMFNet arXiv 2412.16937](https://arxiv.org/pdf/2412.16937)

**BUSIS benchmark (Zhang, Xian, Cheng et al., Healthcare 2022, 10(4):729; arXiv 1801.03182)**
- 562 B-mode images. Annotations follow a standardised procedure involving four radiologists. The paper compares 16 segmentation methods. Data and results are at cvprip.cs.usu.edu/busbench. — [PMC9025635](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9025635/); [arXiv 1801.03182](https://arxiv.org/pdf/1801.03182)
- BUS-Set excluded BUSIS because it "lacks lesion type information", meaning no benign/malignant labels. — [Search summary](https://www.ippt.pan.pl/repository/open/o8356.pdf); [BUS-Set GitHub README: "not used during the study"](https://github.com/corcor27/BUS-Set)

**BUSI_WHU (Huang, Zhang et al.; Renmin Hospital of Wuhan University, China)**
- 927 images (benign and malignant) collected from December 2020 to December 2022. Every image contains a tumour, and the set was built for segmentation. Patients were aged 17–79. Licence **CC BY 4.0**. DOI 10.17632/k6cpmwybk3.3 (v3, 23 Jul 2025). The page does not state per-class counts, annotators, biopsy confirmation or whether masks are included. — [Mendeley Data v3](https://data.mendeley.com/datasets/k6cpmwybk3/3)
- Used as a segmentation dataset with masks (927 images) in a six-dataset cross-generalisation study. — [arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)

**BUS_UC (Iqbal & Sharif, Eng. Appl. Artif. Intell. 2023; Mendeley DOI 10.17632/3ksd7w7jkx.1, 20 Oct 2023)**
- 811 images (358 benign, 453 malignant) at 256×256 px. The tumours were annotated by a radiologist. The images came from an "external website, which does not provide ground truth images". The licence was not visible in the search results. — [Mendeley search summary](https://data.mendeley.com/datasets/3ksd7w7jkx)
- The same contributor's BUSC set (100 benign, 150 malignant, no ground truth) is derived from Rodrigues' Mendeley dataset. — [BUSC Mendeley](https://data.mendeley.com/datasets/vckdnhtw26/1)

**Rodrigues "Breast Ultrasound Image" (Mendeley 2017, DOI 10.17632/wmy84gzngw.1)**
- 250 images (100 benign, 150 malignant), with no masks. These counts come indirectly from the derivative BUSC page; the original record was not opened. — [BUSC Mendeley page](https://data.mendeley.com/datasets/vckdnhtw26)

**Ardakani et al. 2023 (Computers in Biology and Medicine; Iran). Possibly what the brief calls "QAMEBI" (unverified)**
- An open-access database of ultrasound images with radiologist-defined masks for histologically proven benign and malignant lesions. — [PubMed 36535208 (search summary)](https://pubmed.ncbi.nlm.nih.gov/36535208/); [USQ repository](https://research.usq.edu.au/item/z1v44/an-open-access-breast-lesion-ultrasound-image-database-applicable-in-artificial-intelligence-studies)
- A later study used it as 232 images (109 benign + 123 malignant). That study's bibliography gives Ardakani the same DOI as BrEaST, which is likely a citation error. — [arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)

**STU-Hospital (Zhuang et al.; Shantou University, China)**
- 42 images acquired on a GE Voluson E10. GitHub: github.com/xbhlk/STU-Hospital. It is commonly used as a small unseen test set. Licence unconfirmed. — [arXiv 2304.06662 review (search summary)](https://arxiv.org/pdf/2304.06662); [TIB record](https://service.tib.eu/ldmservice/dataset/bibtex/stu)

**OASBUD (Piotrzkowska-Wróblewska et al., Medical Physics 2017, DOI 10.1002/mp.12538; IPPT PAN, Poland)**
- Raw (post-beamforming) RF echoes in Matlab format: 52 malignant and 48 benign lesions from 78 women. Each lesion has an ROI, a BI-RADS category and a class. Hosted on Zenodo record 545928 (31 Aug 2017). An extended version covers 251 tumours (BI-RADS 3–5). — [Zenodo 545928](https://zenodo.org/record/545928); [peeref summary](https://peeref.com/works/4200707); [arXiv 1804.02119](https://arxiv.org/pdf/1804.02119)
- The BUS-Set README calls it a "simple download". — [BUS-Set GitHub](https://github.com/corcor27/BUS-Set)

**RODTOOK / "Thammasat" images (onlinemedicalimages.com)**
- Used in BUS-Set. Images must be downloaded manually from the website and "require all the surrounding annotations removed through cropping". — [BUS-Set GitHub](https://github.com/corcor27/BUS-Set)

**GDPH&SYSUCC (Mo et al., HoVer-Trans, IEEE TMI 2023, DOI 10.1109/TMI.2023.3236011)**
- 2,405 images (886 benign, 1,519 malignant) from Guangdong Provincial People's Hospital and Sun Yat-sen University Cancer Center. It is a classification dataset; the paper's method is ROI-free and no masks are described. — [arXiv 2205.08390](https://arxiv.org/pdf/2205.08390); [ar5iv](https://ar5iv.labs.arxiv.org/html/2205.08390)

**TDSC-ABUS 2023 (MICCAI challenge; Harbin Medical University Cancer Hospital)**
- 200 3D ABUS volumes: train 100 (58 malignant / 42 benign), validation 30 and test 70, with validation and test labels withheld. Volumes range from 843×546×270 to 865×682×354 voxels. Ten annotators, each with more than 5 years of experience, worked in two groups of five using Seg3D, with mutual review. Pathology confirmation is not mentioned. — [arXiv 2501.15588](https://arxiv.org/html/2501.15588v1)
- Access: the participant had to sign a challenge rule agreement and get application approval. No dataset licence is stated; the CC BY 4.0 notice covers the paper only. Files are .nrrd. Platform: tdsc-abus2023.grand-challenge.org. — [arXiv 2501.15588](https://arxiv.org/html/2501.15588v1); [PyPI loader (third-party)](https://pypi.org/project/tdsc-abus2023-pytorch/0.1.6/)

**Other pointers found but not researched**
- BUV/"breast lesion detection in ultrasound videos" (bounding boxes, not masks). — [arXiv 2207.00141](https://arxiv.org/pdf/2207.00141)
- RSNA multivendor, multicentre BUS study data. — [RSNA Atlas](https://atlas.rsna.org/cards/4c713465-a84b-4ae3-9c92-9536e78f215e)
- A chain-of-thought BUS dataset covering all histopathology categories (2025). — [arXiv 2509.17046](https://arxiv.org/pdf/2509.17046)

### Inferences
- Masks plus CC BY 4.0 with confirmed terms: BUS-BRA, BrEaST and BUS-UCLM. BUSI_WHU is also CC BY 4.0, but whether it ships masks should be checked on the Files tab before relying on it.
- On label quality, biopsy verification is strongest in BUS-BRA and BrEaST. BUSIS has the most robust mask protocol (4 radiologists). BUS-UCLM, UDIAT and BUSI_WHU state neither biopsy confirmation nor multi-reader masks.
- BUS-UCLM has 683 images but only 38 patients, so splits must be grouped by patient (or held out as a whole) to avoid leakage. BUS-BRA (1,875 images / 1,064 patients) also needs patient-level grouping.
- BUS_UC images were scraped from an external website. Those images may overlap with RODTOOK/onlinemedicalimages or other public sets, so deduplicate across datasets with perceptual hashing before mixing.
- TDSC-ABUS is a different modality (3D automated, coronal) and needs approval, so it adds little for a handheld 2D model.

### Gaps
- The exact TCIA licence wording for Breast-Lesions-USG could not be read (connection refused). The CC BY 4.0 statement comes from summaries of the paper.
- The UDIAT agreement terms (likely non-commercial or research-only) are unverified, as the PDF was not opened.
- Licences are unconfirmed for BUS_UC, Rodrigues, STU, OASBUD, BUSIS, GDPH&SYSUCC, and BUSI itself (the Kaggle mirror's licence was not checked).
- The access route for GDPH&SYSUCC data was not found.
- "QAMEBI", "BUET-BUSD" and "BUS-Synthetic": no reliable source found under these names.
- Ardakani's exact image count and hosting URL were not confirmed from the primary source.

## Q2. Known data problems (BUSI) and how to clean them

### Takeaway
About 19% of BUSI images are copies or near-copies, sometimes with differing masks. Two duplicates sit across the benign and normal classes. Some images are axillary, and some are non-breast (maxilla) scans. Deduplication lowers nnU-Net Dice by roughly 0.03–0.04, so the app's ~0.75 may be inflated by leakage.

### Cited Findings
- Data in Brief letter (DOI 10.1016/j.dib.2023.109247, May 2023): 155 images (19%), including near-identical ones, are copies of other images. Masks for the same tumour image differ. Two duplicates cross the benign and normal groups. A significant part of the collection shows the axilla rather than the breast. The letter warns that duplicates make models over-learn patterns. — [PMC10293973 (search summary)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10293973/); [IPPT PAN copy](https://www.ippt.pan.pl/repository/open/o8361.pdf)
- The letter's supplementary files appear to be on Mendeley as "Supplementary files DIB-D-23-00350". This is likely the list of duplicates; its contents were not opened. — [Mendeley k8t3gnx9h6](https://data.mendeley.com/datasets/k8t3gnx9h6/1)
- Musah et al. 2025 (arXiv 2508.17768) found duplicated images, non-breast (maxilla) scans and duplicate sets with differing annotations, which caused train/validation leakage. They built three deduplicated versions: A1 drops the first copy, A2 drops the second, and A3 keeps the copy a radiologist judged most accurate (recommended). Their code is at github.com/toufiqmusah/caladan-mama-mia; the paper does not say the cleaned lists are published there. — [arXiv 2508.17768](https://arxiv.org/html/2508.17768v1)
- Effect with nnU-Net (Residual Encoder U-Net), 5-fold CV Dice: BUSI-Full 0.7514; A1 0.7144; A2 0.7179; A3 0.7211. — [arXiv 2508.17768](https://arxiv.org/html/2508.17768v1)
- RODTOOK images carry surrounding annotations and must be cropped. This shows that burned-in annotations also occur in other public sets. — [BUS-Set GitHub](https://github.com/corcor27/BUS-Set)

### Inferences
- Cleaning recipe:
  1. Run perceptual hashing (pHash/dHash plus SSIM) across all images, and also across datasets, to cluster near-duplicates.
  2. Keep one image per cluster, using the letter's supplementary list or the A3 approach, or force each cluster into a single split.
  3. Drop the 2 benign/normal cross-class duplicates and the non-breast (maxilla) images.
  4. Mask or crop burned-in text, calipers and markers.
  5. Re-measure test Dice. A drop of about 0.03–0.04 would be consistent with the published result.
- BUSI has no patient IDs, so patient-level splitting is impossible. Duplicate clustering is the best available proxy.
- Some of the ~18% of test images below Dice 0.5 may come from duplicates with inconsistent masks, or from axilla/non-breast images, rather than from genuine model failure.

### Gaps
- The full text of the letter (exact file lists, and any discussion of burned-in text or mislabelling) could not be read, because the PDF and PMC fetches were blocked.
- No evidence was found that the BUSI authors issued a corrected release.

## Q3. Published benchmarks (in-domain and cross-dataset)

### Takeaway
In-domain Dice is about 0.75 on BUSI with nnU-Net (about 0.72 after deduplication), about 0.77 on BrEaST, and 0.90 or higher on BUSIS. Cross-dataset Dice falls to roughly 0.49–0.66, with BUSI→BrEaST as low as 0.49. Among the training sources tested, BUS-BRA generalises best and BUSI is among the weakest.

### Cited Findings
- nnU-Net, BUSI-A3 → BrEaST (out-of-distribution): Dice 0.4855, IoU 0.4309. BrEaST in-domain (5-fold): Dice 0.7726, IoU 0.6801. — [arXiv 2508.17768](https://arxiv.org/html/2508.17768v1)
- Zhang, Moradi, Saha (McMaster, arXiv 2511.15968), trained on BrEaST (about 214 training images, 256×256):
  - Single-task segmentation Dice: BUSI 0.65, UDIAT 0.78, BUS-UCLM 0.64.
  - Their best consistency-regularised multi-task model: Dice 0.66 / 0.81 / 0.69 and classification AUC 0.79 / 0.74 / 0.79 on BUSI (n=647), UDIAT (n=163) and BUS-UCLM (n=117).
  - A naive multi-task baseline dropped to Dice 0.56 / 0.59 / 0.49.
  - — [arXiv 2511.15968](https://arxiv.org/html/2511.15968v1)
- Methods trained on BUSI and tested on UDIAT (cited by the same paper from Jiang et al.): UNet 0.75, UNet++ 0.75, DeepLabv3+ 0.78, TransUNet 0.72, SwinUNet 0.73. — [arXiv 2511.15968](https://arxiv.org/html/2511.15968v1)
- A separate zero-shot BUSI→UDIAT table reports TransUNet 75.77, UNet 64.53 and UNet++ 52.42 Dice. — [arXiv 2606.15176 (search snippet)](https://arxiv.org/pdf/2606.15176)
- Schmidt & Overhoff (arXiv 2505.23587) ran a 6-dataset cross-generalisation study with a plain U-Net at 256×256. The datasets were Ardakani 232, BrEaST 252, BUS_UC 811, BUS-BRA 1,064, BUSI 697 and BUSI_WHU 927 (3,983 lesion images):
  - Mean Dice over the 30 cross-dataset pairs: 0.59 ± 0.11. The worst 10 pairs averaged 0.50.
  - Mean external recall by training source: BUS-BRA 0.77 (best), BUSI_WHU 0.75, Ardakani 0.74, BUS_UC 0.70, BUSI 0.63, BrEaST 0.57 (worst).
  - A BUSI-trained model reached recall 0.54 on BUS-BRA and 0.57 on BrEaST.
  - PCA-reconstructed inputs raised worst-pair Dice from 0.50 to 0.58 (p=0.03).
  - — [arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)
- BUS-Set (Thomas, Byra, Martí, Yap, Zwiggelaar, Med Phys 2023, 50(5):3223–3243): 1,154 images pooled from four public datasets (BUSI, UDIAT, OASBUD and RODTOOK, per the README) across five scanner types. It evaluates nine architectures with 5-fold CV and MANOVA/ANOVA/Tukey tests. Mask R-CNN differed significantly only from Sk-U-Net, and the authors flag a lesion-size training bias. — [Search summary of MMU e-space record](https://e-space.mmu.ac.uk/632828); [BUS-Set GitHub](https://github.com/corcor27/BUS-Set)
- A search summary credits BUS-Set's best model (Mask R-CNN) with Dice 0.851. This is unverified, and the same summary wrongly said BUS-Set includes BUS-BRA. — [Search summary](https://e-space.mmu.ac.uk/632828)
- BUSIS (562 images): most deep-learning methods reach DSC ≥ 0.90. — [PMC9025635](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9025635/)
- TDSC-ABUS 2023 (3D): best test segmentation Dice was 0.6147 (team T2), with the next teams at about 0.59–0.60. — [arXiv 2501.15588](https://arxiv.org/html/2501.15588v1)
- Classification: HoVer-Trans on GDPH&SYSUCC reached AUC 0.924, accuracy 0.893, sensitivity 0.926, specificity 0.836. — [arXiv 2205.08390](https://ar5iv.labs.arxiv.org/html/2205.08390)
- A 2026 preprint (CLC-YOLO) reports macro Dice of about 87.5–89.2% on BUS-BRA (in-domain; secondary source, unverified). — [arXiv 2609.31702](https://arxiv.org/pdf/2609.31702)

### Inferences
- The app's BUSI Dice of ~0.75 matches published nnU-Net results on duplicate-containing BUSI. On clean data, expect about 0.72 in-domain and about 0.5–0.65 on BUS-BRA or BrEaST.
- BUS-BRA is already on disk, so evaluating the current segmentation model on BUS-BRA masks is a free, immediate external-generalisation test.
- UDIAT appears "easy" externally (0.75–0.81 from BUSI or BrEaST training). BUS-UCLM and BrEaST appear harder, so they are better stress tests.

### Gaps
- The original BUS-BRA paper's own segmentation and classification baseline numbers were not retrieved.
- BUS-Set per-architecture Dice tables were not retrieved (the repository returned 403).
- No published study was found that trains on BUSI+BUS-BRA jointly and tests on BrEaST, UDIAT and BUS-UCLM.

## Q4. Which combination would most improve 2D lesion-segmentation generalisation?

### Takeaway
Train on deduplicated BUSI + BUS-BRA (masks already on disk) + BUSI_WHU (CC BY 4.0, if masks are confirmed) + BUS-UCLM (CC BY 4.0, lesion images only, split by patient). Hold out BrEaST (CC BY 4.0, biopsy and lexicon labels) and UDIAT (licence-gated) as untouched external test sets, plus STU as a small extra test set.

### Cited Findings
- BUS-BRA and BUSI_WHU are the best-generalising training sources, while BUSI and BrEaST are weak sources when used alone. — [arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)
- These sources span different vendors: BUS-BRA uses 4 scanners; BUS-UCLM a Siemens S2000; UDIAT a Siemens Sequoia; STU a GE Voluson E10. — [Zenodo BUS-BRA](https://zenodo.org/record/7730708); [Mendeley BUS-UCLM](https://data.mendeley.com/datasets/7fvgj4jsp7/3); [arXiv 2304.06662](https://arxiv.org/pdf/2304.06662); [TIB STU](https://service.tib.eu/ldmservice/dataset/bibtex/stu)
- Cross-centre performance drops are attributed to domain shift in scanners, protocols and populations. — [arXiv 2511.15968](https://arxiv.org/html/2511.15968v1)
- Multi-task (segmentation plus malignancy) training with consistency regularisation improved external Dice from a small source (BrEaST). — [arXiv 2511.15968](https://arxiv.org/html/2511.15968v1)
- Simple intensity-domain normalisation (PCA reconstruction) mainly helps the worst cross-dataset pairs. — [arXiv 2505.23587](https://arxiv.org/html/2505.23587v1)

### Inferences
- Priority order for downloads:
  1. BrEaST: free, CC BY 4.0, biopsy and lexicon labels; a gold-standard external test set.
  2. BUS-UCLM: free, CC BY 4.0; a new vendor and country; also provides normal images for the classifier.
  3. BUSI_WHU: free, CC BY 4.0, 927 images; check that it includes masks.
  4. UDIAT: sign the agreement; widely used, so results are comparable with the literature.
  5. BUSIS: if accessible; it has 4-radiologist masks.
- Skip TDSC-ABUS (3D), OASBUD (RF data), GDPH&SYSUCC and Rodrigues/BUSC (no masks). Treat BUS_UC as risky because of its provenance and unverified licence.
- Use patient- or cluster-grouped splits, cross-dataset perceptual-hash deduplication, burned-in-text masking, and report Dice per dataset rather than pooled. Track the share of images below Dice 0.5 per external set.
- For the 3-class classifier, only BUSI and BUS-UCLM provide "normal" images in useful numbers (BrEaST has 4), so normal-class external evaluation is limited to BUS-UCLM.

### Gaps
- No head-to-head study of multi-source training mixes for 2D BUS segmentation was found, so the recommended mix is an inference from single-source cross-generalisation results.
