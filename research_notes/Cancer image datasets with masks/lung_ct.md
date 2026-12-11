# Public lung CT datasets with expert tumour/nodule masks, boxes and histology labels (as of December 2026)

Method notes: researched 2026-12-10/11. The TCIA web site (www.cancerimagingarchive.net and wiki.cancerimagingarchive.net) refused connections (ECONNREFUSED) from this machine, PMC showed a browser check, and grand-challenge.org returned 403. To get primary numbers anyway, I installed the official NCI Imaging Data Commons (IDC) index package (`idc-index` 0.13.6 with `idc-index-data` 25.0.5, i.e. **IDC data release v25 dated 2026-09-26**) in a scratch venv and queried its bundled parquet tables locally. The IDC index mirrors the TCIA collections and stores **per-series licence, size and modality**. Figures marked "IDC v25" come from that query. I also read the MSD bucket listing and licence file straight from AWS S3. I did not download any image data.

Key IDC v25 query results (CT image series only, sizes in GiB as IDC reports `series_size_MB`/1024):

| IDC collection | Patients | CT series | CT size | Median CT series | Licence of CT (IDC) | Expert annotation objects in IDC |
|---|---|---|---|---|---|---|
| lidc_idri | 1010 | 1018 | 125.4 GB | 107 MB, 204 slices | CC BY 3.0 | 6,859 DICOM SEG and 6,859 SR (one per reader per nodule), 875 patients, 1.3 GB SEG; CC BY 3.0 |
| nsclc_radiomics (Lung1) | 422 | 422 | 26.3 GB | 65 MB, 124 slices | **CC BY-NC 3.0** | 422 RTSTRUCT (0.57 GB) + 421 SEG (8.0 GB), CC BY-NC 3.0 |
| nsclc_radiogenomics | 211 | 727 | 88.8 GB | 136 MB, 257 slices | CC BY 3.0 | 144 SEG (expert; "3D Slicer segmentation result"/"ePAD Generated DSO"), 0.84 GB, CC BY 3.0 |
| lung_pet_ct_dx | 355 | 1162 | 120.4 GB | 102 MB, 168 slices | CC BY 4.0 | 1,091 SR "Tumor bounding box" series covering 354 patients, CC BY 4.0 |
| qin_lung_ct | 47 | 47 | 2.0 GB | 40 MB | CC BY 3.0 | only algorithm (QIN challenge) and AI SEGs, no expert reference |
| rider_lung_ct | 32 | 561 | 41.8 GB | 68 MB | CC BY 4.0 | RIDER-LungCT-Seg: 59 RTSTRUCT + 59 SEG (manual and automatic GTV) for 31 patients, CC BY 3.0 |
| spie_aapm_lung_ct_challenge | 70 | 70 | 11.8 GB | n/a | CC BY 3.0 | AI SEG only (BAMF) |
| nlst | 26,254 (CT) | 203,111 | 10,878 GB | n/a | CC BY 4.0 | NLSTSeg (601 patients, expert 3D SEG), NLST-Sybil (581, expert boxes), LIDC-annot-NLST501 (501, multi-reader 3D masks) |

Source for the table: [IDC index data v25.0.5 on PyPI](https://pypi.org/project/idc-index-data/) (queried locally); IDC portal collection pages such as [LIDC-IDRI on IDC](https://portal.imaging.datacommons.cancer.gov/collections/lidc_idri) and [RIDER Lung CT on IDC](https://portal.imaging.datacommons.cancer.gov/collections/rider_lung_ct).

## Q1. Which datasets have expert masks or boxes? Fact sheet per dataset (maker, annotation protocol, histology, counts, licence, URL, size, access, format)

### Takeaway
For a first 2D-slice tumour localizer, the best fit is **MSD Task06_Lung**: one 8.53 GiB (9.16 GB) `.tar` of NIfTI CT volumes plus voxel tumour masks, CC BY-SA 4.0, downloadable from AWS without an account. The next options are NSCLC-Radiomics (422 patients with 3D GTV contours, 26.9 GB, **non-commercial**), the NSCLC-Radiogenomics expert-SEG subset (144 patients, CC BY 3.0, and the same Stanford cohort as MSD Lung), LNDb (294 CTs, 30.3 GB, licence statement conflicts) and LIDC-IDRI (1018 scans, up to 4 readers per nodule, CC BY 3.0, 125 GB, but you can download a subset per series from IDC). Lung-PET-CT-Dx has **only bounding boxes**, but it is the one large public set with **biopsy-confirmed subtype labels**.

### Cited Findings

**MSD Task06_Lung (Medical Segmentation Decathlon, lung tumours)**
- Origin: NSCLC patients from Stanford University (Palo Alto). The data was "publicly available through TCIA and previously utilized to create a radiogenomic signature", i.e. it is a subset of NSCLC-Radiogenomics. It holds "96 preoperative thin-section CT scans": section thickness <1.5 mm, 120 kVp, 100–700 mA tube current modulation, pitch 0.9–1.0, sharp kernel. Non-contrast CT; one label (lung tumour). — [Simpson et al. 2019, MSD dataset paper (arXiv 1902.09063, ar5iv)](https://ar5iv.labs.arxiv.org/html/1902.09063)
- Annotation as the paper states it: "The tumour region was denoted by an expert thoracic radiologist on a representative CT cross section using OsiriX." The paper does not describe how the 3D label was produced or whether it was reviewed. — [Simpson et al. 2019](https://ar5iv.labs.arxiv.org/html/1902.09063)
- Format: converted "from standard DICOM to ... NIfTI". Licence: data "made available online under Creative Commons license CC-BY-SA 4.0". — [Simpson et al. 2019](https://ar5iv.labs.arxiv.org/html/1902.09063)
- **Official download (verified 2026-12-10 from the S3 bucket listing):** `https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar` is **9,163,696,640 bytes (8.53 GiB)**, last modified 2020-08-14. The same bucket holds `license.txt` (20,133 bytes), whose text is "Attribution-ShareAlike 4.0 International". — [msd-for-monai S3 bucket listing](https://msd-for-monai.s3-us-west-2.amazonaws.com/?list-type=2); [license.txt](https://msd-for-monai.s3-us-west-2.amazonaws.com/license.txt)
- AWS Open Data registry: bucket `msd-for-monai` (us-west-2), EU mirror `msd-for-monai-eu` (eu-west-2), licence "CC-BY-SA 4.0 International", "No AWS account required" (`aws s3 cp --no-sign-request`), managed by the MONAI team, "a static dataset". — [AWS Registry of Open Data: MSD](https://registry.opendata.aws/msd/)
- **Contents verified directly from the official tar (2026-12-11).** I walked the tar headers with HTTP Range requests against the S3 object, without downloading the images.
  - `dataset.json`: name "Lung", description "Lung and cancer segmentation", reference "The Cancer Imaging Archive", licence "CC-BY-SA 4.0", release "1.0 04/05/2018", tensorImageSize 3D, modality CT, labels {0: background, 1: cancer}, **numTraining 63, numTest 32**.
  - Folders: `imagesTr` 63 files (6.09 GB), `labelsTr` 63 files (5 MB), `imagesTs` 32 files (3.07 GB). **No test labels.**
  - Every folder also contains macOS AppleDouble `._*` companion files (63 + 32 + 63 + 4).
  - 63 + 32 = 95 volumes, one fewer than the paper's "96".
  - **Labels are full 3D voxel masks, not single-slice marks.** Five sampled training labels (lung_053, _022, _041, _069, _014) are 512×512 in-plane at 0.74–0.94 mm, with 240–589 slices at 0.625–1.245 mm spacing. They have tumour on **79, 69, 36, 15 and 70 axial slices** (1,079 to 338,475 tumour voxels), values {0, 1}.
  - Source: [Task06_Lung.tar on S3](https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar) (my own header/label inspection)
- Earlier secondary sources agree on 63 training cases: "expert pixel-level lung tumor annotations from 63 diagnostic CT scans", and an nnU-Net conversion has `"numTraining": 63`. An overview's "64 training and 32 test" is wrong. — [Lab-Rasool nnU-Net model card](https://huggingface.co/Lab-Rasool/CLN-Segmenter-MSD-fold0/blob/main/README.md); [derived dataset.json](https://huggingface.co/Lab-Rasool/CLN-Segmenter-MSD-fold0/blob/main/dataset.json); [MSD Lung overview (Awesome-Medical-Dataset mirror)](https://github.qingwei-s.workers.dev/mehrnia/Awesome-Medical-Dataset/blob/main/resources/MSD_Lung_Tumours.md)
- Mirrors disagree on size and licence: a Hugging Face mirror's commit changed the tag from CC-BY-NC-ND 4.0 to CC-BY-SA 4.0. One Kaggle copy of the 63 training pairs is about 1.64 GB (probably compressed and training-only). Another Kaggle copy, 9.56 GB, is tagged Apache 2.0, which is wrong. — [HF mirror commit](https://huggingface.co/datasets/Novel-BioMedAI/Medical_Segmentation_Decathlon/commit/f2f9890b0576b5dbae03368dff005cc6e93c9512); [Kaggle MSD Lung copy](https://www.kaggle.com/datasets/luumsk/medical-segmentation-decathlon-lung/data)
- Link status: on 2026-12-10, `http://medicaldecathlon.com` gave a TLS certificate mismatch (the host serves a Google Cloud Storage certificate), so treat the AWS bucket as the reliable download route. (Observed directly when fetching.)

**NSCLC-Radiomics ("Lung1", MAASTRO, Aerts et al.)**
- 422 NSCLC patients, pretreatment CT plus clinical outcome data. It is the Lung1 dataset of the Aerts 2014 Nature Communications radiomics study. TCIA DOI 10.7937/K9/TCIA.2015.PF0M9REI, current version 4. IDC status "Ongoing". — [IDC v25 collections index](https://pypi.org/project/idc-index-data/); [TCIA DOI](https://doi.org/10.7937/K9/TCIA.2015.PF0M9REI)
- Annotation: "manual delineation by a radiation oncologist of the 3D volume of the gross tumor volume" (one oncologist, radiotherapy GTV-1 contour, with no multi-reader consensus). — search-result summary of the collection description, via [FAIR metadata paper (PMC7754296)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7754296/)
- **Licence: CC BY-NC 3.0** (Creative Commons Attribution-NonCommercial 3.0 Unported) for the CT, RTSTRUCT and original SEG, per the IDC v25 per-series licence field. Later AI-derived SEG/SR (nnU-Net-BPR) are CC BY 4.0. — [IDC v25](https://pypi.org/project/idc-index-data/). Mirrors conflict: an Academic Torrents copy links CC BY 4.0, and a Hugging Face NIfTI copy says CC BY 3.0. — [Academic Torrents](https://academictorrents.com/details/dab2bec8e2e96350813ecb590b563778df82122d); [HF NSCLC-Radiomics-NIFTI](https://huggingface.co/datasets/farrell236/NSCLC-Radiomics-NIFTI)
- Size (IDC v25): CT 26.3 GB (one CT per patient), RTSTRUCT 0.57 GB; the DICOM-SEG copy is 8.0 GB. — [IDC v25](https://pypi.org/project/idc-index-data/)
- Histology is part of the clinical data (studies report age, sex, TNM and histology from the TCIA clinical file). — [PMC10452490](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10452490/)
- Known issues reported in the TCIA collection notes (search-engine snippet; I could not open the page): LUNG1-128 has no GTV-1 because it was a post-operative case. LUNG1-014, LUNG1-021 and LUNG1-085 are missing some slices. Version 3 re-submitted corrected CTs for LUNG1-083, -095, -137 and -246. — [TCIA NSCLC-Radiomics (DOI landing)](https://doi.org/10.7937/K9/TCIA.2015.PF0M9REI)

**NSCLC Radiogenomics (Stanford University and VA Palo Alto; Bakr, Gevaert, Napel et al.)**
- 211 NSCLC subjects with thin-section CT and PET/CT before surgical excision, plus gene expression and RNA-seq (GEO GSE28827, GSE103584). 144 subjects have CT tumour segmentations. Paper: Bakr et al., Sci Data 2018, doi:10.1038/sdata.2018.202. TCIA DOI 10.7937/K9/TCIA.2017.7HS46ERV. — [Bakr et al. 2018 (PMC6190740)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6190740/)
- IDC v25: CT 88.8 GB in 727 series, **CC BY 3.0**. The 144 expert SEGs ("3D Slicer segmentation result", "ePAD Generated DSO") are 0.84 GB, CC BY 3.0. There are also 198 AI SEGs (BAMF/AIMI, CC BY 4.0). All CT series of the 144 segmented patients total 62.2 GB over 449 series. — [IDC v25](https://pypi.org/project/idc-index-data/)

**LIDC-IDRI (Lung Image Database Consortium; Armato et al. 2011)**
- 1018 cases (1010 patients), clinical thoracic CT, each with an XML file from a **two-phase reading by four experienced thoracic radiologists**. In the blinded phase each radiologist marked lesions alone. In the unblinded phase each reviewed their own marks next to the anonymised marks of the other three. There is **no forced consensus**. Counts: 7,371 lesions marked "nodule" by at least one reader; 2,669 marked "nodule ≥3 mm" by at least one reader, of which 928 (34.7%) were marked by all four. — [Armato et al. 2011, Med Phys (PMC3041807)](https://pmc.ncbi.nlm.nih.gov/articles/PMC3041807)
- Outlines: readers drew outlines for nodules ≥3 mm. Nodules <3 mm and non-nodules got only a centre point. This is what LUNA16 reports as 11,509 "nodule <3 mm" and 19,004 "non-nodule" annotations. — [Setio et al. 2017 (ar5iv)](https://ar5iv.labs.arxiv.org/html/1612.08012)
- Licence: **CC BY 3.0** (Creative Commons Attribution 3.0 Unported). TCIA DOI 10.7937/K9/TCIA.2015.LO9QL9SX (version 4). — [IDC v25](https://pypi.org/project/idc-index-data/); confirmed in [LUNA16 Zenodo record](https://zenodo.org/records/3723295)
- Size (IDC v25): CT 125.4 GB (1018 series; median 107 MB per series). The DICOM-LIDC-IDRI-Nodules analysis result (DOI 10.7937/TCIA.2018.h7umfurq) stores reader outlines as **standard DICOM SEG plus SR with the reader characteristics**: 875 patients, 6,859 SEG series, about 1.3 GB, CC BY 3.0. — [IDC v25](https://pypi.org/project/idc-index-data/)
- Pathology: patient-level diagnosis (benign / primary lung cancer / metastatic; established by biopsy, resection, or 2-year radiological stability) exists for only **157 of 1018** patients. No histological subtype is given. — search snippets of [PMC6006355](https://pmc.ncbi.nlm.nih.gov/articles/PMC6006355). One study used only 113 "diagnosis-definite" cases. — [arXiv 2106.12991](https://arxiv.org/pdf/2106.12991)

**LUNA16 (LIDC-derived nodule-detection challenge; Setio et al. 2017)**
- Of the 1018 LIDC scans, the authors "discarded scans with a slice thickness greater than 3 mm" and scans "with inconsistent slice spacing or missing slices", leaving **888 scans**. The reference standard is nodules ≥3 mm accepted by **at least 3 of 4 radiologists**, giving **1,186 nodules**. Annotations closer together than the sum of their radii were merged, and their position and diameter averaged. Irrelevant findings were excluded from scoring: 1,104 nodules marked by fewer than 3 readers, 11,509 nodules <3 mm and 19,004 non-nodules. — [Setio et al. 2017 (ar5iv)](https://ar5iv.labs.arxiv.org/html/1612.08012)
- Zenodo: Part 1/2 (DOI 10.5281/zenodo.3723295) is 47.7 GB: subset0–6 (6.3–7.3 GB each), annotations.csv (137 kB), candidates.csv (55.4 MB), candidates_V2.zip, seg-lungs-LUNA16.zip (304 MB, lung masks, not nodule masks) and the evaluation script. Part 2/2 holds the remaining subsets. Licence **CC BY 4.0** (underlying LIDC is CC BY 3.0). — [Zenodo LUNA16 part 1](https://zenodo.org/records/3723295); part 2 appears as [Zenodo 4121926](https://zenodo.org/records/4121926) (not opened)
- LUNA16 gives **centroids and diameters only, no masks**. Masks come from LIDC XML (for example via pylidc) or the DICOM SEG above. — [Setio et al. 2017](https://ar5iv.labs.arxiv.org/html/1612.08012)
- The LUNA16 site has stopped processing new submissions. — search snippet of [luna16.grand-challenge.org](https://luna16.grand-challenge.org/)

**LUNA25 (Radboudumc DIAG; NLST-derived malignancy-risk challenge, 2025)**
- Images record (v1.0.0, 2025-02-28): **4,069 low-dose CT scans from 2,120 NLST patients** (enrolled 2002–2004 at 33 US centres), with 555 malignant and 5,608 benign nodules. Images licence **CC BY 4.0**. Total **221.1 GB** (luna25_images.zip.001–.046). A separate `luna25_nodule_blocks.zip` of about 6.8 GB (two parts) contains nodule-centred blocks. — [Zenodo 14223624](https://zenodo.org/records/14223624)
- Annotation record: one CSV (860.9 kB), creators Peeters, Obreja, Antonissen and Jacobs (Radboudumc). **Licence CC BY-NC 4.0**, so the labels are non-commercial even though the images are CC BY. — [Zenodo 14673658](https://zenodo.org/records/14673658)
- Before the challenge, the plan was 5,051 NLST scans (624 malignant, 7,414 benign) for development and a hidden **DLCST** (Danish trial) test set with 65 malignant and 818 benign nodules. The released public set is smaller than the plan. — [ECR 2025 abstract, DIAG](https://www.diagnijmegen.nl/publications/peet25a/)
- Other sources disagree on the licence: one says CC-BY-NC and another CC BY-NC-SA 4.0. — [UNICORN resources](https://unicorn.grand-challenge.org/resources/); [HAID repo](https://github.com/fitushar/HAID)

**LNDb (Lung Nodule Database; CHUSJ Porto / INESC TEC, Portugal)**
- 294 CT scans collected retrospectively at Centro Hospitalar e Universitário de São João, Porto, 2016–2018, built as an external complement to LIDC-IDRI. Zenodo v4 (2023-09-15) totals **30.3 GB**: data0–5.rar (3.8–4.2 GB each), testdata0–1.rar, **masks.rar (22.3 MB)**, nodule CSVs, Fleischner-class CSVs and report text. — [Zenodo LNDb v4](https://zenodo.org/records/6613713)
- Annotation: five radiologists annotated, each CT received one to three independent reads, and nodules ≥3 mm were segmented and characterised subjectively. — [Pedrosa et al. LNDb (arXiv 1911.08434, ar5iv)](https://ar5iv.arxiv.org/html/1911.08434) (via search snippet)
- **Licence conflict:** the Zenodo "Rights" field says CC BY 4.0, but the record description says "CC BY-NC-ND", and earlier versions listed CC BY-NC-ND. It requires citing Pedrosa 2019, Pedrosa 2021 (Med Image Anal 70:102027) and Ferreira 2024 (Sci Data 11:512). — [Zenodo LNDb v4](https://zenodo.org/records/6613713)

**Lung-PET-CT-Dx (Harbin Medical University; Li P. et al. 2020)** – see Q2 for histology
- CT and PET-CT DICOM of patients suspected of lung cancer who had standard-of-care biopsy and PET/CT. "XML Annotation files that indicate tumor location with bounding boxes". Subjects are grouped by tissue histopathology. Citation: Li, Wang, Li, Lu, HuangFu, Wang (2020), *A Large-Scale CT and PET/CT Dataset for Lung Cancer Diagnosis* (Version 5), DOI 10.7937/TCIA.2020.NNC2-0461. — [IDC v25 collections index](https://pypi.org/project/idc-index-data/)
- Annotation protocol: **five academic thoracic radiologists** (two with more than 15 years and three with more than 5 years of experience). One radiologist labelled each subject with LabelImg and the other four verified. The boxes are on individual slices. Re-released as DICOM SR by IDC under CC BY 4.0 (Zenodo 10.5281/zenodo.16989820, 2025-08-28). — [Zenodo Lung-PET-CT-Dx-Annotations](https://zenodo.org/records/16989820)
- Counts: TCIA lists 355 subjects, 436 studies, 1,295 series and 251,135 images (CT and PET/CT). There is a separate CT-only download of 205,459 images. Annotation XMLs total about 17 MB. — search summary of [TCIA collection page](https://www.cancerimagingarchive.net/collection/lung-pet-ct-dx/) (page itself refused connection)
- IDC v25: CT 120.4 GB (1,162 series), whole collection 124.7 GB. **Licence CC BY 4.0** for CT, PET and annotations. Bounding-box SR present for 354 of 355 patients. There are also 151 patients with AI (BAMF) SEGs, which are *not* expert ground truth. — [IDC v25](https://pypi.org/project/idc-index-data/)

**QIN LUNG CT (Moffitt Cancer Center)** – 47 NSCLC patients of mixed stage and histology with pre-surgery diagnostic CT. CT 2.0 GB, CC BY 3.0. IDC holds only algorithm segmentations: QIN multi-site challenge runs (10 patients, three runs each) and AI SEGs. **There is no expert reference mask.** — [IDC v25](https://pypi.org/project/idc-index-data/); [QIN-LungCT-Seg on IDC](https://portal.imaging.datacommons.cancer.gov/analysis_results/QIN-LungCT-Seg)

**RIDER Lung CT ("coffee-break" test–retest; MSKCC, Zhao et al.)** – 32 NSCLC patients, each scanned twice within 15 minutes, reconstructed at multiple parameters (CT 41.8 GB, CC BY 4.0). RIDER-LungCT-Seg (DOI 10.7937/tcia.2020.jit9grk8, CC BY 3.0) adds "manual and automatic segmentations of the gross tumor volume" for 31 patients. It is useful for testing **reproducibility**, not for training. — [IDC v25](https://pypi.org/project/idc-index-data/); search snippet of [IDC RIDER Lung CT page](https://portal.imaging.datacommons.cancer.gov/collections/rider_lung_ct)

**Newer NLST-based expert annotations (2025–2026, all CC BY 4.0, hosted in IDC)**
- **NLSTseg** (Chen K.-H. et al., Sci Data 12:1475, 2025): pixel-level annotations on NLST low-dose CT for 605 patients and 715 lesions (662 tumours, 53 nodules), volumes 0.03–372 cm³. IDC's DICOM-SEG conversion dropped 4 patients for inconsistencies, leaving 601 patients and 705 lesions. — [DOAJ record of NLSTseg](https://library.kab.ac.ug/Record/doaj-art-2e1d2e8800164be79ffcbf3885b83164); [Zenodo 17362624](https://zenodo.org/records/17362624); [arXiv 2609.10858](https://arxiv.org/pdf/2609.10858)
- **NLST-Sybil**: expert planar **bounding boxes** of suspicious lesions for 581 NLST subjects. — [IDC v25 analysis-results index](https://pypi.org/project/idc-index-data/), DOI [10.5281/zenodo.15643334](https://doi.org/10.5281/zenodo.15643334)
- **LIDC-annot-NLST501** (TCIA, IDC entry updated 2026-08-05): LIDC-style annotations of **501 NLST scans**, each read independently four times by 20 radiologists. 23,099 reported lesions; the 6,505 most suspicious nodules and masses carry malignancy ratings and **3D segmentation masks**. — [IDC v25 analysis-results index](https://pypi.org/project/idc-index-data/), DOI [10.7937/y2dx-e334](https://doi.org/10.7937/y2dx-e334)
- Not expert ground truth: BAMF-AIMI annotations are nnU-Net predictions of which "roughly 10%" were reviewed or corrected by a radiologist and a medical student. nnU-Net-BPR annotations on NSCLC-Radiomics and NLST are fully AI-generated. — [IDC v25 analysis-results index](https://pypi.org/project/idc-index-data/), [BAMF Zenodo 8345959](https://doi.org/10.5281/zenodo.8345959), [nnU-Net-BPR Zenodo 7473970](https://doi.org/10.5281/zenodo.7473970)

**Access route and speed**
- All TCIA collections above are mirrored in IDC public buckets: AWS `idc-open-data` in us-east-1, "No AWS account required", with versioning kept across releases. One bucket holds the CC BY data and another the CC-NC data. The `idc-index` package (`idc download <collection|series|manifest>`) downloads with s5cmd. — [AWS registry: NCI IDC](https://registry.opendata.aws/nci-imaging-data-commons/); [idc-index GitHub](https://github.com/ImagingDataCommons/idc-index)
- IDC: more than 95% of its data is CC BY, a small subset is CC-NC, and each file carries its licence in metadata. — search summary of [IDC docs / AWS listing](https://registry.opendata.aws/nci-imaging-data-commons/)

### Inferences
- MSD Lung is a curated subset of NSCLC-Radiogenomics (same Stanford cohort, same TCIA source). **Do not use one for training and the other as an independent test set.** De-duplicate by patient before mixing them. This follows from the Simpson paper's description; I did not do a patient-level ID match.
- Licence tiers for the planned 2D-slice pipeline:
  - **Commercial-safe (attribution only):** LIDC-IDRI and its DICOM SEG, LUNA16, Lung-PET-CT-Dx, NSCLC-Radiogenomics, RIDER, QIN, LUNA25 images, NLSTseg, NLST-Sybil, LIDC-annot-NLST501.
  - **Share-alike:** MSD (CC BY-SA 4.0). Redistributed derived slice/mask exports must stay CC BY-SA. Whether trained weights count as an "adapted work" is legally unsettled.
  - **Non-commercial:** NSCLC-Radiomics (CC BY-NC 3.0) and the LUNA25 labels (CC BY-NC 4.0).
  - **Unclear:** LNDb (CC BY vs CC BY-NC-ND conflict). Treat it as NC-ND until the authors clarify.
- No dataset found requires a signed DUA or registration for the imaging. TCIA/IDC CC data is open via S3, and Zenodo records are open. (NLST *clinical* data such as histology is distributed through NCI CDAS and may need an approved request; not verified, see Gaps.)
- For localisation at slice level, LIDC (multi-reader nodule outlines, mostly small nodules) and NSCLC-Radiomics/MSD (large primary tumours) cover different domains. Small screening nodules and large staged tumours look very different on a 2D slice, so the localizer's training mix should match what users will upload.

### Gaps
- I could not open TCIA's own collection pages (connection refused), so TCIA-page sizes, versions, and any withdrawn or moved notices are taken from IDC v25 and search snippets.
- Resolved: the MSD Task06 tar has 63 labelled training volumes and 32 unlabelled test volumes, and the labels are 3D masks (see the verification bullet above). Still unknown: how the 3D masks were made from the radiologist's "representative cross section" (semi-automatic propagation? review?). The MSD paper does not say.
- I did not open the LUNA16 Part 2/2 file list or get the exact LUNA16 total size. The commonly quoted LUNA16 slice-thickness cutoff of 2.5 mm comes from the challenge site (403 here). The arXiv paper text says ">3 mm".
- LUNA25: I did not find how malignancy was established (NLST histology vs follow-up) or whether the CSV holds point coordinates or diameters.

## Q2. Which datasets carry histology subtype labels that could replace the weak Kaggle 4-class data?

### Takeaway
**Lung-PET-CT-Dx is the only large public CT set found with biopsy-confirmed subtype per patient and tumour boxes.** Verified in IDC v25 from patient-ID letters: **adenocarcinoma 251, small cell 38, squamous 61, large cell only 5** (355 patients). It can replace the Kaggle data for adenocarcinoma vs squamous (and adds small cell). It **cannot support a large-cell class** (5 patients), and it has **no "normal" class**. NSCLC-Radiomics also has a histology field, with large-cell and squamous dominant, but it is CC BY-NC.

### Cited Findings
- Lung-PET-CT-Dx subtype coding is the letter in the patient ID: A = adenocarcinoma, B = small cell carcinoma, G = squamous cell carcinoma, and large cell. — [TCIA wiki via search snippet](https://wiki.cancerimagingarchive.net/pages/viewpage.action?pageId=70224216). IDC's description says ",,C,, with Large Cell Carcinoma". — [IDC v25 collections index](https://pypi.org/project/idc-index-data/)
- **Verified counts (IDC v25, distinct PatientIDs `Lung_Dx-<letter>NNNN`): A 251, B 38, E 5, G 61, total 355. No "C" IDs exist**, so the large-cell letter is **E**, and the "C" in IDC's description is an error. — [IDC v25](https://pypi.org/project/idc-index-data/) (my local query)
- An independent JNM study using Lung-PET-CT-Dx excluded large-cell cases and analysed 350 patients: adenocarcinoma n = 251, squamous n = 61, small cell n = 38. This matches the counts above. — [J Nucl Med study (search snippet)](https://jnm.snmjournals.org/node/136185)
- The Lung-PET-CT-Dx annotations carry a tumour-type assignment for each bounding box. — [Zenodo 16989820](https://zenodo.org/records/16989820)
- NSCLC-Radiomics clinical data includes histology. Secondary studies of Lung1 subsets report large-cell and squamous as the most common types and adenocarcinoma as the minority; their counts differ by inclusion criteria. — [search summary incl. PMC10452490](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10452490/) (exact per-class counts not verified; see Gaps)
- NSCLC Radiogenomics (211 patients) comes with clinical and genomic data. Its paper's data table is the source for histology. — [Bakr et al. 2018](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6190740/) (per-class counts not retrieved)
- LIDC-IDRI has only patient-level benign / primary / metastatic diagnosis for 157 patients, with no subtype. — [PMC6006355 (snippet)](https://pmc.ncbi.nlm.nih.gov/articles/PMC6006355)

### Inferences
- A realistic replacement label set from Lung-PET-CT-Dx is **3 classes (adenocarcinoma / squamous / small cell)**, cropped to the annotated box or full slices with the tumour visible. Large cell (5 patients) is too small to train or validate a class. The app's current large-cell class should be dropped or merged into "NSCLC other", or it needs NSCLC-Radiomics, which is non-commercial.
- "Normal" slices can be taken from slices without tumour in the same scans, or from LIDC scans with no nodules. They should still come from different patients than the cancer slices, and splits must be by patient (`PatientID`) to avoid the leakage that inflates the Kaggle numbers.
- The class balance is strongly toward adenocarcinoma (about 71% of patients), so report balanced accuracy or macro-F1 rather than accuracy.

### Gaps
- Exact NSCLC-Radiomics histology counts from its clinical CSV (TCIA page unreachable). Snippet figures from different subset papers (e.g. ADC about 40–51, LCC about 108–114, SCC about 110–152, NOS about 59–63) could not be tied reliably to a single source.
- NSCLC-Radiogenomics per-subtype counts were not retrieved.
- NLST has pathology-confirmed cancers with histology in its clinical files. Whether those files are open, or need an NCI CDAS data request, was not verified.

## Q3. Known data problems (Kaggle 4-class set, LIDC variability, missing slices, etc.)

### Takeaway
The Kaggle "Chest CT-Scan images" 4-class set has documented duplicate and leakage problems: **85% of "normal" test images duplicate train/valid images**, and one image carries two different cancer labels. So the app's ~97% is probably inflated. Public research sets have smaller, documented problems: LIDC has no reader consensus, NSCLC-Radiomics has missing slices and one case without a GTV, label mirrors carry wrong licences, and IDC's large-cell letter description is wrong.

### Cited Findings
- Kaggle/HF 4-class chest CT (1,000 images: train 613 / valid 72 / test 315). The author hashed every file (MD5 plus perceptual hash with `imagehash.phash`) and found "Only 49 of the 215 `normal` files are distinct images (4.39x duplication)". Other classes show about 1.01–1.02x duplication. "85% of the `normal` images in the original `test` folder are exact or near-duplicate copies" of train/valid. "A single image is filed under two mutually exclusive labels" (large cell vs squamous). After de-duplication, 824 unique images remained, and EfficientNet-B0 on a clean patient-free split reached 0.933 accuracy and 0.886 macro-F1. — [efficientnet-lung-cancer-diagnosis README](https://github.com/yunussgultekiin/efficientnet-lung-cancer-diagnosis). The source there is a Hugging Face mirror (Kabil007, Apache-2.0) of the Kaggle data credited to Mohamed Hany. — [same README](https://github.com/yunussgultekiin/efficientnet-lung-cancer-diagnosis); [search summary](https://github.com/openmedlab/Awesome-Medical-Dataset/blob/main/resources/ChestCT-Scan_images.md)
- Provenance: I found no original-author statement of where the Kaggle images come from, and no patient IDs. — [Awesome-Medical-Dataset entry](https://github.com/openmedlab/Awesome-Medical-Dataset/blob/main/resources/ChestCT-Scan_images.md)
- LIDC inter-reader variability: only 928 of 2,669 nodules ≥3 mm were marked by all four readers (34.7%). The protocol deliberately avoided forced consensus. — [Armato 2011](https://pmc.ncbi.nlm.nih.gov/articles/PMC3041807). Common practice is a 50% consensus mask built with pylidc. — search summary (lidc nodule-segmentation papers). An RSNA 2014 abstract reported inter-observer Dice of 0.77 ± 0.09 on LIDC nodules. — [RSNA 2014 abstract](https://archive.rsna.org/2014/14046034.html)
- LUNA16 had to exclude LIDC scans with inconsistent slice spacing or missing slices (1018 → 888). — [Setio 2017](https://ar5iv.labs.arxiv.org/html/1612.08012)
- NSCLC-Radiomics: LUNG1-128 has no GTV (post-operative case). LUNG1-014, -021 and -085 are missing slices. Four CTs were replaced in version 3. — TCIA notes via search snippet, [TCIA DOI](https://doi.org/10.7937/K9/TCIA.2015.PF0M9REI)
- MSD Lung:
  - The paper's annotation description mentions only a single "representative CT cross section", although the released labels are 3D masks spanning 15–79 slices in the five cases I checked. — [Simpson 2019](https://ar5iv.labs.arxiv.org/html/1902.09063); [Task06_Lung.tar](https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar) (own inspection)
  - The official tar contains macOS AppleDouble `._lung_XXX.nii.gz` files next to every real file. They are tiny non-NIfTI files, so a loader that globs `*.nii.gz` will crash on them. Filter out names starting with `._`.
  - Test labels are absent, so only 63 volumes are usable for supervised training and validation.
  - Source for both: [Task06_Lung.tar](https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar) (own inspection)
  - Mirrors disagree on licence and size. — [HF commit](https://huggingface.co/datasets/Novel-BioMedAI/Medical_Segmentation_Decathlon/commit/f2f9890b0576b5dbae03368dff005cc6e93c9512); [Kaggle](https://www.kaggle.com/datasets/luumsk/medical-segmentation-decathlon-lung/data)
- Lung-PET-CT-Dx: IDC's description gives "C" as the large-cell letter, but actual IDs use "E" (verified, see Q2). Kaggle mirrors list the licence as "Unknown", although the TCIA/IDC licence is CC BY 4.0. — [Kaggle mirror](https://www.kaggle.com/datasets/rangan2510/lung-pet-ct-dx/data); [IDC v25](https://pypi.org/project/idc-index-data/)
- LNDb: its Zenodo record states two different licences. — [Zenodo LNDb](https://zenodo.org/records/6613713)
- NLSTseg: 4 patients were dropped during DICOM conversion for data inconsistencies. — [arXiv 2609.10858 (snippet)](https://arxiv.org/pdf/2609.10858)

### Inferences
- Re-evaluate the current Kaggle EfficientNet-B0 on a hash-deduplicated split before trusting the 97%. The README's clean-split 93% / 0.886 macro-F1 is closer to the real level, and it is still within one web-scraped image source, so external validity is unknown.
- When extracting 2D slices, check per series for consistent `SliceThickness` and spacing and for missing instances. Missing slices broke 130 LIDC scans for LUNA16.

### Gaps
- I found no published audit of Lung-PET-CT-Dx box quality (for example boxes that fall on PET rather than CT series, or missing boxes). Check that each box's referenced SOPInstanceUID is a CT instance before training.

## Q4. Published benchmarks

### Takeaway
Reference numbers: **MSD lung tumour Dice is about 0.69 on the hidden test set** (nnU-Net 69.20; 66.85 in cross-validation). **LUNA16 CPM:** 0.811 best single full-detection system, 0.908 best single FP-reduction system, 0.952 best FP-reduction ensemble. **LIDC nodule segmentation:** human inter-observer Dice about 0.77. **Lung-PET-CT-Dx subtype classification:** results vary widely, from 92.7% accuracy (3 classes, radiomics + SVM, split unclear) down to 0.72 accuracy and 0.68 AUC for pooled multi-site ADC-vs-SQC with CT+PET.

### Cited Findings
- nnU-Net on MSD Task06 (lung tumour, label 1): **test-set Dice 69.20**; five-fold cross-validation Dice 66.85 (3D U-Net cascade). The 2D U-Net scored 52.68 in CV. — [Isensee et al., nnU-Net (arXiv 1809.10486, ar5iv)](https://ar5iv.labs.arxiv.org/html/1809.10486)
- A community model card states that "published nnU-Net Task06 range (0.69–0.78 across various reports)"; this is not peer-reviewed. — [Lab-Rasool model card](https://huggingface.co/Lab-Rasool/CLN-Segmenter-MSD-fold0/blob/main/README.md)
- LUNA16 CPM is the mean sensitivity at 1/8, 1/4, 1/2, 1, 2, 4 and 8 false positives per scan. Best full-detection system: ZNET, CPM 0.811. Best FP-reduction system: CUMedVis, CPM 0.908. Best FP-reduction ensemble (CUMedVis + DIAG CONVNET + ZNET): CPM 0.952. Combined candidate detectors reached 98.3% sensitivity (1,166/1,186). Ensembles reached over 95% sensitivity at fewer than 1 FP per scan. The best systems found nodules the original LIDC readers had missed. — [Setio et al. 2017 (ar5iv)](https://ar5iv.labs.arxiv.org/html/1612.08012)
- LIDC nodule segmentation: in an RSNA 2014 abstract, an automatic method had mean Dice 0.75 ± 0.16 against 0.77 ± 0.09 inter-observer. — [RSNA 2014](https://archive.rsna.org/2014/14046034.html)
- Lung-PET-CT-Dx subtype classification: Dunn, Pierobon and Wei (Bioengineering 10(6):690, 2023, doi:10.3390/bioengineering10060690) applied a public DL segmentation model (iMRRN) to CT of the 355 patients. They report a 4.35% segmentation failure rate. They extracted radiomics, used **over-sampling for class imbalance**, and tested seven classifiers. The best, an SVM, reached **92.7% accuracy (AUC 0.97)** for ADC / SCLC / SCC. The abstract does not give the per-class N or the split. If over-sampling happened before the split, the figure would be inflated (not verified). — [Dunn et al. 2023 (Europe PMC record)](https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=PMCID:PMC10295141&resultType=core&format=json); [PMC10295141](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10295141/)
- Multi-stage CT+PET fusion pooled Lung-PET-CT-Dx (only 74 ADC + 24 SQC with both CT and PET) with two other cohorts (714 subjects total, 5-fold CV). CT branch: accuracy 0.607, AUC 0.489. CT+PET model: accuracy 0.724, AUC 0.681. — [arXiv 2501.12425](https://arxiv.org/html/2501.12425v1)
- LUNA25: a preliminary in-house AI had mean AUC 0.91 [0.87–0.95] for malignancy on the external DLCST test set. — [ECR 2025 abstract](https://www.diagnijmegen.nl/publications/peet25a/)
- NLSTseg baseline: a 2D U-Net reached 0.95 IoU **on the training set** (not a generalisation estimate). — [NLSTseg record](https://library.kab.ac.ug/Record/doaj-art-2e1d2e8800164be79ffcbf3885b83164)

### Inferences
- For a first 2D-slice localizer trained on MSD Lung only (63 volumes), expect a per-volume Dice well below the 3D nnU-Net's 0.69. In nnU-Net's own CV, the 2D U-Net scored 0.53 vs 0.67 for 3D. Report per-slice detection metrics (hit rate of tumour slices, centroid error) as well as Dice.
- The spread of subtype results (0.93 single-site radiomics vs 0.49 AUC from the CT branch in a multi-site setting) means CT-only subtype prediction is hard. A 97% 4-class figure on web images is not credible as a clinical estimate.

### Gaps
- I could not open Antonelli et al. 2022 (Nat Commun, MSD results; PMC browser check), so the challenge-wide lung Dice and NSD rankings are missing.
- I found no peer-reviewed LIDC Dice benchmark under a stated 50%-consensus ground truth.

## Q5. Smallest practical download for a first 2D-slice localizer, and download plan

### Takeaway
Download **MSD Task06_Lung first**: a single 9.16 GB (8.53 GiB) tar from `https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar` (EU mirror bucket `msd-for-monai-eu`), CC BY-SA 4.0, no login. It holds 63 labelled NIfTI image/3D-mask pairs (verified) plus 32 unlabelled test volumes, ready for axial slice extraction. Expect about 6.4 hours at 0.4 MB/s, likely much faster from S3. Next, for a commercial-safe, larger and more varied set, fetch a **patient subset of LIDC-IDRI DICOM plus DICOM-SEG from IDC** (about 0.11 GB per scan; for example 100 patients is about 12–13 GB). For subtype work, fetch **Lung-PET-CT-Dx CT plus box SRs from IDC** (CT 120 GB in total; it can be subset per patient).

### Cited Findings
- MSD Task06_Lung.tar: 9,163,696,640 bytes in `s3://msd-for-monai` (us-west-2), anonymous access (`--no-sign-request`), CC BY-SA 4.0, EU mirror `msd-for-monai-eu`. — [S3 listing](https://msd-for-monai.s3-us-west-2.amazonaws.com/?list-type=2); [AWS registry](https://registry.opendata.aws/msd/)
- Inside the tar, the labelled part (imagesTr 6.09 GB + labelsTr 5 MB) is about two-thirds of the bytes. The unlabelled imagesTs (3.07 GB) is useless for supervised training. The tar is uncompressed, and S3 honours HTTP Range (each header request took about 2.9 s from this machine). So you could fetch only the `imagesTr` and `labelsTr` members by byte offset, about 6.1 GB instead of 9.16 GB. I saved a member list with byte offsets during research at `C:\Users\MOHAMMED\AppData\Local\Temp\claude\s\034916005374\scratchpad\idcq\msd_members.json` (temporary location). — [Task06_Lung.tar](https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar) (own inspection)
- The masks are 512×512 axial slices at 0.74–0.94 mm in-plane and 0.625–1.245 mm slice spacing. Tumour appears on 15–79 axial slices per sampled case. — own inspection of 5 labels
- Other compact options with expert 3D masks, ranked by size:
  - **NSCLC-Radiogenomics expert-SEG patients:** 144 patients, SEG 0.84 GB. All CT for these patients is 62.2 GB, but each SEG references one CT series (about 125–136 MB average/median).
  - **NSCLC-Radiomics:** CT 26.3 GB + RTSTRUCT 0.57 GB, 422 patients, CC BY-NC 3.0.
  - **LNDb:** 30.3 GB total, masks 22.3 MB.
  - **LIDC-IDRI:** 125.4 GB CT + 1.3 GB SEG, but downloadable per patient.
  - **LUNA16:** subsets of 6.3–7.3 GB each, centroids only.
  - Sources: [IDC v25](https://pypi.org/project/idc-index-data/); [Zenodo LNDb](https://zenodo.org/records/6613713); [Zenodo LUNA16](https://zenodo.org/records/3723295)
- IDC downloads are anonymous S3/GCS through s5cmd (`pip install idc-index`; `idc download <collection_id | SeriesInstanceUID | manifest>`). They are not GitHub-hosted, so the slow GitHub-asset limit does not apply. — [idc-index GitHub](https://github.com/ImagingDataCommons/idc-index); [AWS registry: IDC](https://registry.opendata.aws/nci-imaging-data-commons/)
- Zenodo also offers per-file downloads with MD5s, for example LUNA25 `luna25_nodule_blocks.zip` (about 6.8 GB) instead of the full 221 GB of images. — [Zenodo 14223624](https://zenodo.org/records/14223624)

### Inferences
- MSD alone gives a rough order of 63 × about 15–80 ≈ 1,000–5,000 tumour-positive axial slices. This is extrapolated from 5 sampled cases, not counted. Positive slices from the same patient are highly correlated, so split by volume.
- Order of downloads:
  1. MSD Task06 (8.5 GiB, or about 6.1 GB if you fetch only the training members) to build and debug the slice extractor and 2D localizer.
  2. 100–200 LIDC patients through IDC (about 12–25 GB) for small nodules and multi-reader masks (use a ≥50% reader-agreement mask).
  3. Lung-PET-CT-Dx CT plus boxes, possibly only the about 98 patients that are not adenocarcinoma plus a matched adenocarcinoma sample, to train subtype and box-level localisation together.
  4. NSCLC-Radiomics only if non-commercial use is acceptable.
- Hold out NSCLC-Radiogenomics patients overlapping MSD, and split everything by patient.
- On a slow link, use segmented parallel range downloads, for example `aria2c -x 8` on the S3 URL. S3 supports HTTP Range, which I used to read the tar headers. Check the final byte count (9,163,696,640) because the bucket listing gives no MD5.

### Gaps
- An exact byte count for "only the CT series referenced by expert SEGs/boxes" was not computed. It needs IDC's `seg_index` (a network fetch I skipped). The per-series medians above give estimates.
- I did not measure actual AWS/Zenodo throughput from this machine.
