# Public skin dermoscopy datasets for lesion classification and segmentation (fact sheet, checked 2026-12-10)

Context for the report writer: the app already has HAM10000 (7-class classifier, EfficientNetV2-S), ISIC 2016 Task 1 (900 train / 379 test masks; current 192 px segmentation model reaches test Dice ~0.90) and some ISIC 2018 zip files of unknown task. Everything below was checked against official ISIC pages, Harvard Dataverse, or peer-reviewed / arXiv dataset papers unless marked LOWER TRUST.

## Q1. Which datasets give lesion MASKS beyond ISIC 2016, and how good, licensed and downloadable are they?

### Takeaway
The largest masked sets are HAM10000's segmentation masks (10,015 images, one dermatologist, CC BY-NC 4.0, 10.8 MB zip on Harvard Dataverse) and ISIC 2018 Task 1 (2,594 train / 100 val / 1,000 test; test masks are now downloadable). ISIC 2017 Task 1 (2,000 / 150 / 600, CC-0) largely overlaps ISIC 2018. PH2 (200 images, Portugal) is the standard external test set but has no Creative Commons licence and its official page returned 404. Derm7pt has no masks and is CC BY-NC-ND. ISIC challenge masks were made with three different methods, so their boundaries are not consistent with each other.

### Cited Findings

**ISIC 2016 Task 1 (baseline the app already has)**
- 900 training JPEGs and 900 binary mask PNGs (training data zip 602 MB, GT zip 6 MB). Test: 379 images (232 MB) and test GT (2 MB). Licence CC-0. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- The masks are "expert manual tracing of the lesion" boundaries. The 900 training images are 19% melanoma and 81% nevi. The 379 test images are 20% melanoma and 80% nevi. Image sizes range from 0.5 to 12 MP. — [Gutman et al. 2016, arXiv:1605.01397](https://arxiv.org/abs/1605.01397); [Mirikharaji et al. survey, arXiv:2206.00356](https://arxiv.org/abs/2206.00356)

**ISIC 2017 Task 1**
- 2,000 training, 150 validation and 600 test images, with one binary mask per image. Files: `ISIC-2017_Training_Data.zip` (5.8 GB, also contains 2,000 superpixel PNGs), `ISIC-2017_Training_Part1_GroundTruth.zip` (9 MB), `ISIC-2017_Validation_Data.zip` (878 MB), `ISIC-2017_Validation_Part1_GroundTruth.zip` (559 KB), `ISIC-2017_Test_v2_Data.zip` (5.4 GB), `ISIC-2017_Test_v2_Part1_GroundTruth.zip` (18 MB). Licence CC-0. Test ground truth is public. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- Class mix: training is 18.7% melanoma, 12.7% seborrheic keratosis and 68.6% nevi. Test is 19.5% melanoma, 15% SK and 65.5% nevi. Images range from 0.5 to 29 MP. — [Mirikharaji et al., arXiv:2206.00356](https://arxiv.org/abs/2206.00356)
- The challenge paper calls the masks "expert manual tracing of the lesion boundaries". Pixel value 255 is lesion and 0 is background. — [Codella et al. 2017, arXiv:1710.05006](https://arxiv.org/abs/1710.05006)
- The ISIC Archive actually holds several masks for many of these images. Of the 2,000 ISIC 2017 images, 1,290 have 1 annotation, 616 have 2, 67 have 3 and 27 have 4 or more. — [Ribeiro et al. 2019, arXiv:1906.02415](https://arxiv.org/abs/1906.02415)

**ISIC 2018 Task 1 (the app may already have these zips)**
- 2,594 training images with masks, plus 100 validation and 1,000 test images. Training images are 20% melanoma, 72% nevi and 8% SK, ranging from 0.5 to 29 MP. — [Codella et al. 2019, arXiv:1902.03368](https://arxiv.org/abs/1902.03368); [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
- Use these filenames to identify which tasks the app's zips belong to:
  - Shared Task 1/2 input images: `ISIC2018_Task1-2_Training_Input.zip` (10.4 GB), `ISIC2018_Task1-2_Validation_Input.zip` (228 MB), `ISIC2018_Task1-2_Test_Input.zip` (2.2 GB, 1,000 images).
  - Task 1 masks: `ISIC2018_Task1_Training_GroundTruth.zip` (26 MB), `ISIC2018_Task1_Validation_GroundTruth.zip` (742 KB), `ISIC2018_Task1_Test_GroundTruth.zip` (9 MB).
  - Task 2 attribute masks: `ISIC2018_Task2_*_GroundTruth*.zip` (33 MB / 1 MB / 11 MB).
  - Task 3 classification: `ISIC2018_Task3_Training_Input.zip` (2.6 GB, 10,015 images, which is HAM10000), `ISIC2018_Task3_Test_Input.zip` (401 MB, 1,512 images), `ISIC2018_Task3_Test_GroundTruth.zip` (11 KB).
  - The page lists the 2018 licence as CC-BY-NC (CC BY-NC 4.0) and requires HAM10000 and MSK attribution. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- Task 1 test masks are now listed as downloadable. In 2022 the test set was available only through a live leaderboard, and of 36 papers from 2021–2022 reporting ISIC 2018 results, only 1 used it. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/); [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
- Multiple annotations exist in the ISIC Archive for ISIC 2018 Task 1 images. Ribeiro et al. counted 2,588 images: 1,488 with 1 mask, 995 with 2, 71 with 3 and 34 with 4 or more. — [Ribeiro et al., arXiv:1906.02415](https://arxiv.org/abs/1906.02415)
- **How ISIC challenge masks were made.** Quoting the challenge organizers, Ribeiro et al. list three methods: "(1) a semi-automated flood-fill algorithm, with parameters chosen by a human expert; (2) a manual polygon tracing by a human expert; (3) a fully-automated algorithm, reviewed and accepted by a human expert." They describe the resulting borders as, respectively, very irregular, very smooth, and in-between or "pixelated". — [Ribeiro et al., arXiv:1906.02415](https://arxiv.org/abs/1906.02415). (The original challenge2018 task page now redirects to challenge.isic-archive.com/landing/2018, which no longer shows this text.)

**HAM10000 lesion segmentation masks**
- Harvard Dataverse doi:10.7910/DVN/DBW86T, version 4, released 2023-02-07 (first published 2018-06-04). Licence "Creative Commons Attribution-NonCommercial 4.0 International Public License".
  - Mask file: `HAM10000_segmentations_lesion_tschandl.zip` (10,808,743 bytes), described as "Binary lesion-segmentations curated by a single dermatologist". The description says "a single dermatologist (Tschandl P) created binary segmentation masks for all 10015 images".
  - Images: `HAM10000_images_part_1.zip` (1.37 GB) and `_part_2.zip` (1.40 GB).
  - Dataverse also hosts the ISIC 2018 Task 3 test images (`ISIC2018_Task3_Test_Images.zip`, 421 MB, described as 1,511 images) and `ISIC2018_Task3_Test_GroundTruth.tab`, made public in 2023.
  - — [Harvard Dataverse HAM10000](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/DBW86T) (read via the [Dataverse API](https://dataverse.harvard.edu/api/datasets/:persistentId/?persistentId=doi:10.7910/DVN/DBW86T))
- The masks were made for the 2020 human–computer collaboration study (Tschandl et al., Nature Medicine 2020). The survey calls this "the single largest publicly available skin lesion segmentation dataset". — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
- No registration is needed; Dataverse is an open download.

**PH2 (Hospital Pedro Hispano, Portugal)**
- 200 dermoscopic images: 80 common nevi, 80 atypical nevi, 40 melanomas. 8-bit RGB at 768×560 px. Each image has a binary lesion mask of the same size, plus colour masks (white, red, light brown, dark brown, blue-gray, black), dermoscopic structure labels and a clinical diagnosis. Annotations were made by expert dermatologists. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356); [PH2 paper, IEEE EMBC 2013](https://ieeexplore.ieee.org/abstract/document/6610779/references); [ADDI project page](https://www.fc.up.pt/addi/ph2%20database.html)
- Licence: no Creative Commons licence is stated. The database is "freely available for research and benchmarking", the download needs a registration form, and users are asked to share results with the authors. The HAM10000 paper lists PH2's licence as "Research & Educational" with 20.5% pathologic verification. — [ADDI page (via search snippet)](https://www.fc.up.pt/addi/ph2%20database.html); [Tschandl et al. 2018, Table 1](https://arxiv.org/abs/1803.10417)
- **Link status: the official ADDI page (`https://www.fc.up.pt/addi/ph2%20database.html`) returned HTTP 404 when fetched on 2026-12-10.** The page may have moved or be temporarily down. Mirrors exist (e.g., Kaggle/GitHub) but are LOWER TRUST and do not carry a clear licence.
- PH2 is the second most-used segmentation dataset after the ISIC sets: 56 of 177 surveyed papers used it. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)

**Derm7pt (SFU, "Atlas of Dermoscopy")**
- The SFU download page offers `release_v0.zip` with "all the 2045 images" (clinical and dermoscopic). Licence is "CC BY-NC-ND: Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International". A password request form is required. No segmentation masks are mentioned. — [SFU derm7pt download page](https://derm.cs.sfu.ca/Download.html)
- Labels follow the 7-point checklist and come from the Interactive Atlas of Dermoscopy, published as derm7pt by Kawahara et al. (2019). — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356). Licence conflict: the survey says the data were placed "in public domain", but the official download page states CC BY-NC-ND 4.0. Treat CC BY-NC-ND as binding.

**Other mask sources**
- ISIC Archive overall: when Ribeiro et al. checked (2019), 13,779 of 23,907 archive images had segmentation ground truth and 2,233 had two or more masks. — [Ribeiro et al.](https://arxiv.org/abs/1906.02415)
- ISIC Archive licensing is per contributor: "CC-0, CC-BY, or CC-BY NC". — [SLICE-3D descriptor, Sci Data 2024](https://doi.org/10.1038/s41597-024-03743-w)
- Edinburgh DermoFit Image Library: 1,300 clinical (not dermoscopic) images in 10 categories with region annotations, taken with a Canon EOS 350D. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356). Licence not verified here (see Gaps).
- PAD-UFES-20 (smartphone clinical photos) has no masks. The survey names it as an example of a dataset lacking manual delineations. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)

### Inferences
- **Best next download for segmentation: HAM10000 masks (10.8 MB).** The app already has the HAM10000 images, so this adds 10,015 masks for almost no download. Labelling is consistent because one dermatologist did it all. It uses the same CC BY-NC 4.0 licence the app already accepts for HAM10000.
- **Second: ISIC 2018 Task 1 masks (26 MB GT).** Only worth adding if the app's ISIC 2018 zips include `ISIC2018_Task1-2_*_Input` (10.4 GB training images). Otherwise the image download is large.
- ISIC 2017 Task 1 probably adds few new images beyond ISIC 2018 Task 1. Ribeiro's counts (2,000 vs 2,588) and the shared ISIC_xxxxxxx IDs suggest heavy reuse. This should be checked by image ID or hash before downloading 12 GB.
- **PH2 is best used as an external test set only.** Its masks come from a different hospital and annotation style, which gives a cleaner generalisation check than the ISIC 2016 test set. Its unclear licence makes it unsuitable for shipping model weights trained on it in a commercial product.
- Mixing ISIC masks made by flood-fill, polygon and automated methods with HAM10000's single-annotator masks may teach the model inconsistent border styles. Light morphological post-processing or per-source evaluation would help. Ribeiro et al. tested opening, closing and convex-hull conditioning of the ground truth.

### Gaps
- How the HAM10000 masks were made (fully manual or algorithm-assisted then corrected) is not stated in the Dataverse text retrieved. It only says "created by"/"curated by" a single dermatologist. The Tschandl 2020 Nature Medicine methods section was not retrieved.
- The exact overlap of image IDs between ISIC 2016, 2017 and 2018 Task 1 sets was not found in a primary source. See Q3 for Cassidy et al.
- PH2's current official URL: the ADDI page returned 404, and no new official location was found.
- The derm7pt case count (often cited as ~1,011 cases) and train/val/test split files were not confirmed from the official page.
- DermoFit licence and price were not verified. It is believed to be a paid or academic licence, not open.
- Current ISIC Archive totals (how many images have masks in Dec 2026) were not retrieved from api.isic-archive.com.

## Q2. Classification datasets: label verification, patient IDs, licence, size, URL

### Takeaway
For a dermoscopy classifier, the most useful additions to HAM10000 are:
- **BCN20000:** 18,946 images and 8 classes. Malignant lesions are histology-confirmed, it includes hard sites like nails and mucosa, and the Sci Data paper gives CC BY 4.0.
- **ISIC 2019 training set:** 25,331 images, which is HAM10000 + BCN + MSK. Test labels are now downloadable.

ISIC 2020 adds 33,126 images with patient IDs, but they are mostly unbiopsied benign lesions with only 584 melanomas. Its labels are binary in practice and its test labels are not public. SLICE-3D (ISIC 2024) and PAD-UFES-20 are not dermoscopy.

### Cited Findings

**HAM10000 / ISIC 2018 Task 3 (what the app already has)**
- 10,015 images: akiec 327, bcc 514, bkl 1,099, df 115, mel 1,113, nv 6,705, vasc 142. 53.3% were pathologically verified. The rest rely on follow-up (nevi only, ≥1.5 years or 3 visits unchanged), expert consensus of two authors, or in-vivo confocal microscopy. Licence CC BY-NC 4.0. — [Tschandl et al. 2018, Sci Data 5:180161](https://arxiv.org/abs/1803.10417)
- Pathology share varies by sub-source: Rosendahl (Australia) 100%, ViDIR Legacy 100%, ViDIR Current 77.1%, ViDIR MoleMax 1.2% (MoleMax is mostly follow-up nevi). — [Tschandl et al. 2018, Table 1](https://arxiv.org/abs/1803.10417)
- There are lesion IDs but no patient IDs. "different images of the same lesion were labeled with a common identifier string". — [Tschandl et al. 2018](https://arxiv.org/abs/1803.10417)
- ISIC 2018 Task 3 extras: `ISIC2018_Task3_Training_LesionGroupings.csv` (10,015 entries grouping images by lesion with the diagnosis-confirmation type) and test images with a "supplement" CSV giving localisation and source dataset. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- The ISIC 2018 Task 3 test set has 1,512 images split two ways. The internal part (1,196 images) comes from the same sources as training (Austria, Australia). The external part (316 images) comes from Turkey, New Zealand, Sweden and Argentina. Test ground truth is now public, both on the ISIC page and on Dataverse since 2023. — [Codella et al. 2019](https://arxiv.org/abs/1902.03368); [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/); [Harvard Dataverse](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/DBW86T). Minor count conflict: Dataverse describes 1,511 test images, while the ISIC page and paper say 1,512.

**ISIC 2019**
- Training: 25,331 JPEGs (9.1 GB) with a GT CSV. Test: 8,238 JPEGs (3.6 GB) with `ISIC_2019_Test_GroundTruth.csv` (454 KB, "including scoring and validation weights"), which is now downloadable. The metadata covers age, sex, anatomic site and, for training only, a "common lesion identifier". Licence CC-BY-NC. Required citations: BCN_20000, HAM10000 and MSK (Codella 2017). — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- Training class mix: 18% MEL, 51% NV, 13% BCC, 3.5% AK, 10% BKL, 1% DF, 1% VASC, 2.5% SCC. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
- The test set has an extra "unknown"/OOD class, which explains the low winning BACC (see Q4). — [ISIC 2019 leaderboard](https://challenge.isic-archive.com/leaderboards/2019/); [Gessert et al., arXiv:1910.03910](https://arxiv.org/abs/1910.03910)

**BCN20000 (Hospital Clínic Barcelona)**
- 18,946 dermoscopic images of 5,583 lesions, taken 2010–2016. Train 12,413 and test 6,533; diagnosis labels are given only for training. There are 8 training classes (NV, MEL, BCC, SCC, BKL, AK, DF, VASC) and the test set adds a 9th OOD "unknown" class. The data include nails, mucosa, lesions too large for the dermatoscope, and hypopigmented lesions. — [Hernández-Pérez et al. 2024, Sci Data 11:641](https://doi.org/10.1038/s41597-024-03387-w)
- Verification: "Every melanoma diagnosis was confirmed through histopathologic examination". Other malignant tumours were also histologically confirmed. Benign lesions were confirmed by histology, confocal microscopy, or the clinical diagnosis of two experienced dermatologists. Several readers checked plausibility, and images without unanimous agreement were discarded. — [Hernández-Pérez et al. 2024](https://doi.org/10.1038/s41597-024-03387-w)
- Training class counts include SCC 431, BKL 1,138, BCC 2,809, AK 737, DF 124 and VASC 111. — [Hernández-Pérez et al. 2024, Table 1](https://doi.org/10.1038/s41597-024-03387-w)
- **Licence conflict:** the Sci Data paper says all records are released under CC BY 4.0 on Figshare (doi:10.6084/m9.figshare.24140028). The ISIC 2019 page lists ISIC 2019 (which includes BCN_20000) as CC-BY-NC. — [Hernández-Pérez et al. 2024](https://doi.org/10.1038/s41597-024-03387-w); [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- The earlier 2019 arXiv version described 19,424 images, against 18,946 in the 2024 release. — [Combalia et al. 2019, arXiv:1908.02288](https://arxiv.org/abs/1908.02288)

**ISIC 2020 (SIIM-ISIC Melanoma)**
- 33,126 training dermoscopic images from 2,056 patients, about 16 lesions per patient. 584 (1.8%) are histopathologically confirmed melanomas.
  - Breakdown: benign not biopsied 31,118 (94%), benign biopsied 1,424 (4%), melanoma 584 (2%), so only about 6% are histopathology-verified.
  - Non-biopsied lesions were labelled benign through expert consensus or ≥6 months of follow-up.
  - Contributing sites: MSK, Melanoma Institute Australia/Sydney, Univ. Queensland, Med. Univ. Vienna and Hospital Clínic Barcelona; the test set also includes Athens.
  - Licence CC BY-NC 4.0, doi:10.34970/2020-ds01.
  - — [Rotemberg et al. 2021, Sci Data 8:34](https://doi.org/10.1038/s41597-021-00815-z)
- **Patient IDs are present**, and lesion IDs are in GroundTruth_v2. Files: `ISIC_2020_Training_JPEG.zip` (23 GB), DICOM versions (48.9 GB, plus a 23 GB "corrected" version) and `ISIC_2020_Training_Duplicates.csv` (425 duplicates). Test: 10,982 images (6.7 GB JPEG); test ground truth is "Not Available". — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)

**ISIC 2024 / SLICE-3D (not dermoscopy)**
- 401,059 lesion crops (1.2 GB) of 15 mm × 15 mm field of view, extracted from VECTRA WB360 3D total-body photographs. "comparable in optical resolution to smartphone images". They come from 7 centres and 1,000+ patients, 2015–2024. Labels are malignancy values. Test set not available. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/); [Kurtansky et al. 2024, Sci Data](https://doi.org/10.1038/s41597-024-03743-w)
- Licence: SLICE-3D is CC-BY-NC. A **SLICE-3D Permissive** subset (217,477 crops, 623 MB) is **CC-BY**. Per-institution subsets are CC-BY or CC-BY-NC. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/); [Kurtansky et al. 2024](https://doi.org/10.1038/s41597-024-03743-w)

**MILK10k (new, 2025)**
- Training: 10,480 JPEGs for 5,240 lesions (314 MB), with lesion-level diagnoses. Test: 958 images for 479 lesions, labels not available; a benchmark is open. Licence CC-BY-NC, doi:10.34970/648456. Citation: Tschandl et al., J Invest Dermatol 2026;146(2):357-364.e7. — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)

**PAD-UFES-20 (smartphone clinical photos, not dermoscopy)**
- 2,298 images of 1,641 lesions from 1,373 patients, 6 diagnoses. 58.4% of lesions are biopsy-proven, and all BCC, SCC and MEL are biopsied. Mendeley Data doi:10.17632/zr7vgbcyr2.1. — [Pacheco et al. 2020, Data in Brief (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7479321); [Mendeley Data](https://data.mendeley.com/datasets/zr7vgbcyr2)

**PH2 and Derm7pt for classification**
- PH2: 200 images (40 melanomas, 160 nevi), 20.5% pathology-verified, "Research & Educational" licence. — [Tschandl et al. 2018, Table 1](https://arxiv.org/abs/1803.10417)
- Derm7pt: 2,045 clinical and dermoscopic images with 7-point checklist labels, CC BY-NC-ND 4.0. — [SFU download page](https://derm.cs.sfu.ca/Download.html)

**ISIC 2016 / 2017 classification sets**
- ISIC 2017 classification: melanoma (374 train / 30 val / 117 test), SK (254 / 42 / 90), nevi (1,372 / 78 / 393). CC-0. — [Codella et al. 2017](https://arxiv.org/abs/1710.05006); [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- In early 2018 the CC-0 ISIC Archive was 26.3% pathology-verified and heavily skewed to melanocytic lesions (12,893 of 13,786 images were nevi or melanoma). — [Tschandl et al. 2018](https://arxiv.org/abs/1803.10417)

### Inferences
- **For a better multi-class dermoscopy classifier, train on the ISIC 2019 training set (25,331 images).** It adds BCN20000 and MSK images, the SCC class, and more BCC and AK. Validate on the now-public ISIC 2019 test labels or the ISIC 2018 Task 3 test set. HAM10000 must be removed from any test or validation set built from ISIC 2019 data (see Q3).
- ISIC 2020 is mainly useful for melanoma-vs-benign and patient-grouped validation. 94% of its "benign" labels are not biopsied, so it does not add fine-grained classes.
- SLICE-3D and PAD-UFES-20 are a different image domain (TBP crops and smartphone photos). They belong only in a separate non-dermoscopy model or a robustness test set, not in the dermoscopy classifier's training data.
- **Licences are non-commercial almost everywhere.** HAM10000, ISIC 2018/2019/2020, SLICE-3D, MILK10k and Derm7pt (also no-derivatives) are non-commercial. The CC-0 sets (ISIC 2016/2017), the CC-BY SLICE-3D Permissive subset, and possibly BCN20000 via Figshare are the only permissive options. If the app is or might become commercial, the report writer should flag this prominently.

### Gaps
- Whether BCN20000's Figshare CSV includes patient or lesion IDs could not be confirmed. The paper says it holds age, sex, anatomic site, capture date, diagnosis and split, and it reports lesion-level counts.
- Sizes, licences and verification rates of the individual MSK collections (MSK-1…MSK-5) in the ISIC Archive were not retrieved.
- The PAD-UFES-20 licence was not confirmed from the Mendeley page (commonly reported as CC BY 4.0; unverified).
- The ISIC 2024 malignant count and patient-ID availability were not extracted.
- Whether MILK10k pairs clinical and dermoscopic images (2 images per lesion suggests it) was not confirmed.

## Q3. Known data problems: duplicates, same-lesion images, leakage, test labels, label noise, mask inconsistency

### Takeaway
The major traps are:
- HAM10000 is both the ISIC 2018 Task 3 training set and part of the ISIC 2019 training set.
- 10,015 HAM images come from only 7,470 lesions.
- ISIC 2020 contains 425 known pixel-identical duplicates.
- ISIC releases from 2016 to 2020 share duplicates, including test-to-train crossings.
- ISIC masks come from three annotation methods, with a median inter-annotator kappa of only about 0.74–0.76.

Split by lesion ID (or patient ID where it exists) and deduplicate by image ID and hash before any evaluation.

### Cited Findings
- **Same lesion, multiple images in HAM10000.** The 10,015 images come from 7,470 unique lesions. 1,956 lesion IDs (26.18%) have 2 or more images: 1,423 have 2, 490 have 3, 34 have 4 and 5 have 5. DermaMNIST's official splits ignored this and leak across train, validation and test (for example, 51 images from 40 lesions appear in all three). — [Abhishek et al. 2024, arXiv:2401.14497](https://arxiv.org/abs/2401.14497)
- **HAM10000 metadata errors.** A fastdup search plus human review of the 1,000 most similar pairs found 18 "missed duplicate" pairs (same lesion, different lesion_id). 7 of these pairs leak across DermaMNIST partitions. — [Abhishek et al. 2024](https://arxiv.org/abs/2401.14497)
- **HAM10000 is ISIC 2018 Task 3 training** ("The training dataset for classification was the HAM10000 dataset"), and ISIC 2019 training requires HAM10000 citation because it includes it. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356); [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- **ISIC 2020 duplicates.** "Due to a clerical error … 425 pixelwise identical duplicate images were ingested". They were left in to mirror the Kaggle competition and are listed in `ISIC_2020_Training_Duplicates.csv`. — [Rotemberg et al. 2021](https://doi.org/10.1038/s41597-021-00815-z); [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/)
- **Cross-year ISIC duplicates (Cassidy et al. 2022, Medical Image Analysis).** The study analysed ISIC 2016–2020 and found duplicates within and between datasets, including test-to-train crossings. It proposes a duplicate-removal strategy and a curated training list on GitHub. — [Cassidy et al. 2022, MMU e-space record](https://e-space.mmu.ac.uk/631025)
  - LOWER TRUST, from a search-engine summary only (the full text could not be downloaded): MD5-hash deduplication; 14,310 duplicates removed from training; a curated set of 56,987 images (4,905 melanoma); best melanoma AUC of about 0.80 on the ISIC 2020 test set.
- **Test labels.**
  - Now available: ISIC 2016, 2017 and 2018 (all tasks) and ISIC 2019, as downloadable GT files.
  - Not available: ISIC 2020, ISIC 2024 and MILK10k test labels.
  - ISIC 2018 Task 3 test GT was made public in 2023 (also on Dataverse).
  - — [ISIC Challenge Datasets](https://challenge.isic-archive.com/data/); [Harvard Dataverse](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/DBW86T)
- **Label noise and verification.**
  - Only 53.3% of HAM10000 and about 6% of ISIC 2020 labels are histopathology-verified. — [Tschandl et al. 2018](https://arxiv.org/abs/1803.10417); [Rotemberg et al. 2021](https://doi.org/10.1038/s41597-021-00815-z)
  - HAM10000 authors note that histopathologic diagnoses "showed high variability within and between sites including typos". These were manually harmonised. — [Tschandl et al. 2018](https://arxiv.org/abs/1803.10417)
  - In ISIC 2020, severely dysplastic nevi are coded benign, and melanoma in situ and invasive melanoma are both coded as melanoma. — [Rotemberg et al. 2021](https://doi.org/10.1038/s41597-021-00815-z)
- **Distribution shift.** ISIC 2018 Task 3 deliberately added an external test partition: 316 images from Turkey, New Zealand, Sweden and Argentina. The organisers note some submissions overfit and do better on internal than external data. — [Codella et al. 2019](https://arxiv.org/abs/1902.03368). BCN20000 says HAM10000-trained algorithms "underperformed on out-of-distribution images". — [Hernández-Pérez et al. 2024](https://doi.org/10.1038/s41597-024-03387-w)
- **Mask inconsistency.**
  - Three ISIC annotation methods (flood-fill, polygon, automated + review). Median Cohen's kappa between annotators of the same lesion is 0.7438 for ISIC 2017, 0.7552 for ISIC 2018 and 0.7185 for the whole archive. The 25th percentiles are about 0.57–0.60. — [Ribeiro et al. 2019](https://arxiv.org/abs/1906.02415)
  - Three experts on 100 ISIC 2016 images agreed with pairwise Jaccard 0.743, 0.754 and 0.861 (mean 0.786, range 0.118). This was the basis for the 0.65 threshold in ISIC 2018 "thresholded Jaccard". — [Codella et al. 2019](https://arxiv.org/abs/1902.03368)
  - Fortina et al. (2012) had 12 dermatologists annotate 77 images. Mean pairwise XOR disagreement was about 15%, and above 28% in 10% of cases. More experienced dermatologists drew tighter borders. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
  - The ISIC 2017 Task 1 paper calls its masks "expert manual tracing", while Ribeiro quotes the organisers listing three methods. The published release does not say which method was used for which image.

### Inferences
- **The app's current Dice ~0.90 on the ISIC 2016 test set may be compromised if ISIC 2017 or 2018 Task 1 images are added to training.** Cassidy et al. report test-to-train crossings across years, so every new training image should be filtered against the 379 ISIC 2016 test IDs (ISIC_xxxxxxx) and by perceptual or MD5 hash.
- If the classifier is retrained on ISIC 2019, HAM10000 or ISIC 2018 Task 3 data cannot be used as a test set (they are inside ISIC 2019 training). Use the ISIC 2019 test GT instead, or the BCN20000 / ISIC 2018 external partition, and group splits by `lesion_id` (HAM, ISIC 2019) or `patient_id` (ISIC 2020).
- Inter-annotator Jaccard averages about 0.79 and Dice about 0.88 (computed with Dice = 2J/(1+J)). A Dice of 0.90 is therefore already near the human-agreement ceiling on ISIC data. Further gains should be judged on failure rate (share of images with Jaccard < 0.65) and on external PH2 performance, not mean Dice.

### Gaps
- Exact Cassidy et al. duplicate counts per dataset pair (e.g., ISIC 2016 test ∩ ISIC 2017/2018 train) could not be verified from the full text (PDF download failed; PubMed blocked).
- No primary source was found that quantifies overlap between ISIC 2018 Task 1 images and HAM10000 images.

## Q4. Published benchmark results to compare against

### Takeaway
Official challenge winners:

| Challenge | Winning result |
|---|---|
| ISIC 2016 segmentation | Dice 0.910 / Jaccard 0.843 |
| ISIC 2017 segmentation | Jaccard 0.765 / Dice 0.849 |
| ISIC 2018 segmentation | thresholded Jaccard 0.802 (mean Jaccard 0.838); live leaderboard best later 0.836 |
| ISIC 2018 Task 3 classification | BACC 0.885 |
| ISIC 2019 classification (with unknown class) | BACC 0.636 |

Recent papers claim Dice 0.92–0.98 on ISIC 2018 and PH2, but mostly on self-made splits, so they are not comparable to official test results.

### Cited Findings
- **ISIC 2016 Task 1 (379 test images).** Top submission: accuracy 0.953, sensitivity 0.910, specificity 0.965, **Dice 0.910, Jaccard 0.843**. Ranking used Jaccard. — [Gutman et al. 2016](https://arxiv.org/abs/1605.01397)
- **ISIC 2016 classification (Task 3).** Top: AP 0.637, AUC 0.804. — [Gutman et al. 2016](https://arxiv.org/abs/1605.01397)
- **ISIC 2017 Task 1 (600 test images).** 21 submissions. Winner: mean **Jaccard 0.765, Dice 0.849**, accuracy 93.4%, from an FCN ensemble. 156 of 600 images (26%) scored Jaccard ≤ 0.7 and 91 (15.2%) scored ≤ 0.6. — [Codella et al. 2017](https://arxiv.org/abs/1710.05006)
- **ISIC 2017 classification.** Top average AUC was 0.911 (melanoma AUC 0.868, SK AUC 0.953). A linear SVM fusion of all submissions reached average AUC 0.926. — [Codella et al. 2017](https://arxiv.org/abs/1710.05006)
- **ISIC 2018 Task 1 (1,000 test images).** 112 submissions. The winner reached **thresholded Jaccard 0.802**, mean Jaccard 0.838 and failure rate 0.093.
  - Per class for the winner: melanoma TJ 0.792, nevi TJ 0.832, seborrheic keratosis only TJ 0.577 (failure rate 0.310).
  - The ranks 2–5 scored TJ 0.801, 0.799, 0.798 and 0.796.
  - "most methods still fail to properly segment over 10% of images".
  - — [Codella et al. 2019](https://arxiv.org/abs/1902.03368)
- **ISIC 2018 live leaderboard.** Best thresholded Jaccard was 83.6% even with external data allowed (per the 2022/23 survey). — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)
- **ISIC 2018 Task 3 (1,512 test images).** Top balanced multi-class accuracy was **0.885**. — [Codella et al. 2019](https://arxiv.org/abs/1902.03368)
- **ISIC 2019.** Rank 1 was DAISYLab (ensemble of multi-resolution EfficientNets and SENet154, with external data) at **BACC 0.636** for Task 1 (images only) and 0.634 for Task 2 (with metadata). Rank 2 (DysionAI) scored 0.607. The test set includes the unknown class. — [ISIC 2019 leaderboard](https://challenge.isic-archive.com/leaderboards/2019/); [Gessert et al. 2019, arXiv:1910.03910](https://arxiv.org/abs/1910.03910)
- **Recent self-reported segmentation numbers (LOWER TRUST: protocols differ, mostly random splits rather than the official test set; from search snippets):**
  - H-Fusion SEG (Sci Rep 2025): ISIC 2018 Dice 0.963, IoU 0.933. — [PMC12480924](https://pmc.ncbi.nlm.nih.gov/articles/PMC12480924)
  - LEDNet + Swin-UMamba hybrid (Sci Rep, Feb 2026): ISIC 2018 Dice 0.975, PH2 0.980. — [DOAJ record](https://doaj.org/article/2d6f2dc299f741bf80d13722f8cfdcab)
  - MDSkin-Net (zero-shot transfer): PH2 DSC 92.28%, ISIC 2018 DSC 88.81%. — [arXiv:2609.30855](https://arxiv.org/pdf/2609.30855)
  - Unsupervised USL-Net: ISIC 2018 Dice about 80.8%. — [arXiv:2309.13289](https://arxiv.org/pdf/2309.13289)
- **How results are usually reported.** Of 177 surveyed segmentation papers, 168 use ISIC data and ISIC 2017 is the most common (117 papers). Most report results on their own splits rather than official hidden tests. — [Mirikharaji et al.](https://arxiv.org/abs/2206.00356)

### Inferences
- The app's Dice ~0.90 on the ISIC 2016 test set is roughly at the level of the 2016 winner (Dice 0.910), even at 192 px input. Dice is sensitive to the evaluation resolution, so the app should report Dice and Jaccard computed on original-resolution masks to compare fairly.
- The ISIC 2018 winner's mean Jaccard of 0.838 converts to Dice ≈ 0.912 (2J/(1+J)). After training on ISIC 2018 Task 1 + HAM10000 masks, a realistic target on the official ISIC 2018 Task 1 test set (now public) is thresholded Jaccard ≥ 0.80 with a failure rate below 10%. Recent papers' 0.96–0.98 Dice claims should not be used as targets.
- For classification, the 7-class HAM10000 model should be compared with the ISIC 2018 Task 3 top BACC of 0.885 on the official 1,512-image test set (labels now public). It should not be compared with random HAM10000 splits, which leak lesions.

### Gaps
- The current (Dec 2026) state of the ISIC 2018 Task 1 and Task 3 live leaderboards (whether still open, and the best scores) was not retrieved.
- No peer-reviewed benchmark using the official ISIC 2018 Task 1 test set with 2024–2026 methods (e.g., SAM/MedSAM-based) was verified.
- No authoritative "official" PH2 benchmark protocol exists. Papers train on ISIC and test on all 200 PH2 images, or use random PH2 splits, so PH2 numbers are not directly comparable.
