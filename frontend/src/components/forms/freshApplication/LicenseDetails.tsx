'use client';
import React, { useState, useEffect } from 'react';
import { Input } from '../elements/Input';
import { Select } from '../elements/Select';
import { FormSkeleton } from '../elements/FormSkeleton';
import { FormStepHeader } from '../elements/FormStepHeader';
import FormFooter from '../elements/footer';
import { WeaponsService, Weapon } from '../../../services/weapons';
import { FileUploadService } from '../../../api/fileUploadService';
import { getFileSizeError, MB } from '../../../utils/fileValidation';
import { useRouter } from 'next/navigation';
import { useApplicationForm } from '../../../hooks/useApplicationForm';
import { FORM_ROUTES } from '../../../config/formRoutes';
import { FieldRule } from '../../../utils/validation/types';
import { useFormValidation } from '../../../hooks/useFormValidation';
import { useScrollToFirstError } from '../../../utils/scrollToFirstError';

const LICENSE_DETAILS_FIELD_ORDER: readonly string[] = [
  'needForLicense',
  'armsCategory',
  'weaponSelection',
  'areaOfValidity',
  'ammunitionDescription',
  'specialConsiderationReason',
  'licencePlaceArea',
  'wildBeastsSpecification',
];

const initialState = {
  licenseDetails: [
    {
      needForLicense: '',
      armsCategory: '',
      requestedWeaponIds: [],
      areaOfValidity: '',
      ammunitionDescription: '', // Added missing field
      specialConsiderationReason: '',
      licencePlaceArea: '',
      wildBeastsSpecification: '',
      specialClaimsEvidence: [], // Local files before upload
      uploadedFiles: [], // API response data for uploaded files
    },
  ],
};

const licenseDetailRules: FieldRule[] = [
  {
    name: 'needForLicense',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Need for license is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      return d?.needForLicense ? '' : 'Need for license is required';
    },
  },
  {
    name: 'armsCategory',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Arms category is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      return d?.armsCategory ? '' : 'Arms category is required';
    },
  },
  {
    name: 'weaponSelection',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Select weapon types is required.' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      return (d?.requestedWeaponIds?.length > 0) ? '' : 'Select weapon types is required.';
    },
  },
  {
    name: 'areaOfValidity',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Area of validity is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      return d?.areaOfValidity ? '' : 'Area of validity is required';
    },
  },
  {
    name: 'ammunitionDescription',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Ammunition description is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      const val = d?.ammunitionDescription || '';
      if (!val.trim()) return 'Ammunition description is required';
      if (val.startsWith(' ')) return 'Input cannot start with a space.';
      if (/^[^A-Za-z0-9]/.test(val)) return 'Input cannot start with a special character.';
      return '';
    },
  },
  {
    name: 'specialConsiderationReason',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Special consideration reason is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      const val = d?.specialConsiderationReason?.trim() || '';
      if (!val) return 'Special consideration reason is required';
      if (val.startsWith(' ')) return 'Input cannot start with a space.';
      if (/^[^A-Za-z]/.test(val)) return 'Input cannot start with a special character.';
      return '';
    },
  },
  {
    name: 'licencePlaceArea',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Place or area for licence is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      const val = d?.licencePlaceArea?.trim() || '';
      if (!val) return 'Place or area for licence is required';
      if (val.startsWith(' ')) return 'Input cannot start with a space.';
      if (/^[^A-Za-z0-9]/.test(val)) return 'Input cannot start with a special character.';
      return '';
    },
  },
  {
    name: 'wildBeastsSpecification',
    type: 'custom',
    required: true,
    errorMessages: { required: 'Wild beasts specification is required' },
    customValidator: (_, form) => {
      const d = form.licenseDetails?.[0];
      const val = d?.wildBeastsSpecification?.trim() || '';
      if (!val) return 'Wild beasts specification is required';
      if (val.startsWith(' ')) return 'Input cannot start with a space.';
      if (/^[^A-Za-z]/.test(val)) return 'Input cannot start with a special character.';
      return '';
    },
  },
];

const LicenseDetails = () => {
  const router = useRouter();
  const validation = useFormValidation(licenseDetailRules);
  const { formRef: scrollFormRef, registerFieldRef, triggerScrollToFirstError } = useScrollToFirstError(LICENSE_DETAILS_FIELD_ORDER);

  const {
    form,
    setForm,
    applicantId,
    almsLicenseId,
    isSubmitting,
    submitError,
    submitSuccess,
    isLoading,
    saveFormData,
    navigateToNext,
    loadExistingData,
    fieldErrors,
    setFieldErrors,
  } = useApplicationForm({
    initialState,
    formSection: 'license-details',
    validationRules: validation.validateAll,
  });

  const [weapons, setWeapons] = useState<Weapon[]>([]);
  const [loadingWeapons, setLoadingWeapons] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  const formRef = React.useRef(form);
  formRef.current = form;

  // Helper function to safely get license detail
  const getLicenseDetail = () => {
    return form.licenseDetails?.[0] || {};
  };

  // Upload pending files when applicationId becomes available
  useEffect(() => {
    if (applicantId) {
      uploadPendingFiles();
    }
  }, [applicantId]);

  // Fetch weapons on component mount
  useEffect(() => {
    const loadWeapons = async () => {
      try {
        setLoadingWeapons(true);
        const list = await WeaponsService.getAll();
        const items = (list || []).map(w => ({ id: w.id, name: w.name })) as Weapon[];
        setWeapons(items);
      } catch {
        // Fallback weapons if API fails
        setWeapons([
          { id: 1, name: 'Revolver' },
          { id: 2, name: 'Pistol' },
          { id: 3, name: 'Rifle' },
          { id: 4, name: 'Shotgun' },
          { id: 5, name: 'Airgun' },
        ]);
      } finally {
        setLoadingWeapons(false);
      }
    };
    loadWeapons();
  }, []);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    const fieldValue = type === 'checkbox' ? checked : value;

    setForm((prev: any) => ({
      ...prev,
      licenseDetails: [
        { ...(prev.licenseDetails?.[0] || {}), [name]: fieldValue },
        ...prev.licenseDetails.slice(1),
      ],
    }));

    // Real-time validation
    const updatedForm = {
      ...form,
      licenseDetails: [{ ...(form.licenseDetails?.[0] || {}), [name]: fieldValue }],
    };
    const error = validation.processChange(name, String(fieldValue), updatedForm).error;
    setFieldErrors((prev: any) => ({ ...prev, [name]: error }));
  };

  const handleBlur = (
    e: React.FocusEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    const trimmed = value.trim();
    if (trimmed !== value) {
      setForm((prev: any) => ({
        ...prev,
        licenseDetails: [
          { ...(prev.licenseDetails?.[0] || {}), [name]: trimmed },
          ...prev.licenseDetails.slice(1),
        ],
      }));
    }
    const updatedForm = {
      ...form,
      licenseDetails: [{ ...(form.licenseDetails?.[0] || {}), [name]: trimmed }],
    };
    const error = validation.processBlur(name, trimmed, updatedForm).error;
    setFieldErrors((prev: any) => ({ ...prev, [name]: error }));
  };

  const handleWeaponChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const weaponId = Number(e.target.value);
    if (!e.target.value || weaponId === 0 || isNaN(weaponId)) return; // Skip placeholder / invalid

    const currentForm = formRef.current;
    const currentLicenseDetails = currentForm.licenseDetails || [{}];
    const currentDetail = currentLicenseDetails[0] || {};
    const currentWeapons = currentDetail.requestedWeaponIds || [];

    const updatedWeapons = currentWeapons.includes(weaponId)
      ? currentWeapons.filter((id: number) => id !== weaponId)
      : [...currentWeapons, weaponId];

    const newForm = {
      ...currentForm,
      licenseDetails: [
        {
          ...currentDetail,
          requestedWeaponIds: updatedWeapons,
        },
        ...(currentLicenseDetails.slice(1) || []),
      ],
    };

    formRef.current = newForm;
    setForm(newForm);

    // Real-time validation for weapon selection
    const { error } = validation.processChange('weaponSelection', '', newForm);
    setFieldErrors((prev: any) => ({ ...prev, weaponSelection: error }));
  };

  const handleWeaponBlur = () => {
    const currentForm = formRef.current;
    const { error } = validation.processBlur('weaponSelection', '', currentForm);
    setFieldErrors((prev: any) => ({ ...prev, weaponSelection: error }));
  };

  const handleAreaChange = (area: string, checked: boolean) => {
    if (!checked) return;
    setForm((prev: any) => {
      // Ensure licenseDetails array exists and has at least one element
      const currentLicenseDetails = prev.licenseDetails || [{}];
      const currentDetail = currentLicenseDetails[0] || {};

      const newForm = {
        ...prev,
        licenseDetails: [
          {
            ...currentDetail,
            areaOfValidity: area,
          },
        ],
      };
      return newForm;
    });

    // Real-time validation for area of validity
    const detail = getLicenseDetail();
    const newAreaValue = area;
    const updatedForm = { ...form, licenseDetails: [{ ...detail, areaOfValidity: newAreaValue }] };
    const { error } = validation.processChange('areaOfValidity', newAreaValue, updatedForm);
    setFieldErrors((prev: any) => ({ ...prev, areaOfValidity: error }));
  };

  // File upload handler for multiple files with API integration
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEvidenceError(null);

    const sizeError = getFileSizeError(file, 3 * MB);
    if (sizeError) {
      setEvidenceError(sizeError);
      e.target.value = '';
      return;
    }

    // Check current file count limit
    const currentFiles = getLicenseDetail().specialClaimsEvidence || [];
    const uploadedFiles = getLicenseDetail().uploadedFiles || [];
    const totalFiles = currentFiles.length + uploadedFiles.length;

    if (totalFiles >= 1) {
      return;
    }
    // If we have an applicationId, upload immediately
    if (applicantId) {
      try {
        setUploadingFiles(true);
        setUploadProgress(`Uploading ${file.name}...`);

        const uploadResponse = await FileUploadService.uploadFile(
          applicantId,
          file,
          'OTHER',
          'Evidence document for special consideration claims'
        );

        // Add uploaded file reference to form state
        setForm((prev: any) => {
          const currentLicenseDetails = prev.licenseDetails || [{}];
          const currentDetail = currentLicenseDetails[0] || {};
          const currentUploadedFiles = currentDetail.uploadedFiles || [];

          const newForm = {
            ...prev,
            licenseDetails: [
              {
                ...currentDetail,
                uploadedFiles: [...currentUploadedFiles, uploadResponse.data],
              },
            ],
          };
          return newForm;
        });

        setUploadProgress('');
      } catch (error: any) {
        setEvidenceError(`Could not upload "${file.name}". ${error?.message || 'Please try again.'}`);
        setUploadProgress('');
      } finally {
        setUploadingFiles(false);
      }
    } else {
      // If no applicationId, store locally for later upload
      setForm((prev: any) => {
        const currentLicenseDetails = prev.licenseDetails || [{}];
        const currentDetail = currentLicenseDetails[0] || {};
        const currentFiles = currentDetail.specialClaimsEvidence || [];

        const updatedFiles = [...currentFiles, file];

        const newForm = {
          ...prev,
          licenseDetails: [
            {
              ...currentDetail,
              specialClaimsEvidence: updatedFiles,
            },
          ],
        };
        return newForm;
      });
    }

    // Reset the input to allow selecting the same file again
    e.target.value = '';
  };

  // Remove specific file (local or uploaded)
  const removeFile = async (indexToRemove: number, isUploaded: boolean = false) => {
    if (isUploaded) {
      const currentDetail = getLicenseDetail();
      const currentUploadedFiles = currentDetail.uploadedFiles || [];
      const fileToRemove = currentUploadedFiles[indexToRemove];
      
      const rawId = fileToRemove?.id || fileToRemove?.uploadId;
      const fileId = rawId ? parseInt(String(rawId), 10) : null;
      
      if (fileId && !isNaN(fileId)) {
        try {
          await FileUploadService.deleteFile(fileId);
        } catch (error: any) {
          console.error('[LicenseDetails] failed to delete file:', error);
          setEvidenceError(`Could not remove the file. ${error?.message || 'Please try again.'}`);
          return;
        }
      } else {
        console.warn('[LicenseDetails] No valid file ID found to delete from server:', fileToRemove);
      }
    }

    setForm((prev: any) => {
      const currentLicenseDetails = prev.licenseDetails || [{}];
      const currentDetail = currentLicenseDetails[0] || {};

      if (isUploaded) {
        const currentUploadedFiles = currentDetail.uploadedFiles || [];
        const updatedUploadedFiles = currentUploadedFiles.filter(
          (_: any, index: number) => index !== indexToRemove
        );

        return {
          ...prev,
          licenseDetails: [
            {
              ...currentDetail,
              uploadedFiles: updatedUploadedFiles,
            },
          ],
        };
      } else {
        const currentFiles = currentDetail.specialClaimsEvidence || [];
        const updatedFiles = currentFiles.filter(
          (_: any, index: number) => index !== indexToRemove
        );

        return {
          ...prev,
          licenseDetails: [
            {
              ...currentDetail,
              specialClaimsEvidence: updatedFiles,
            },
          ],
        };
      }
    });
  };

  // Upload pending local files when applicationId becomes available
  const uploadPendingFiles = async () => {
    if (!applicantId) return;

    const pendingFiles = getLicenseDetail().specialClaimsEvidence || [];
    if (pendingFiles.length === 0) return;

    try {
      setUploadingFiles(true);
      setUploadProgress(`Uploading ${pendingFiles.length} files...`);

      const uploadResponses = await FileUploadService.uploadMultipleFiles(
        applicantId,
        pendingFiles.map((file: File) => ({
          file,
          fileType: 'OTHER',
          description: 'Evidence document for special consideration claims'
        }))
      );

      // Move files from pending to uploaded
      setForm((prev: any) => {
        const currentLicenseDetails = prev.licenseDetails || [{}];
        const currentDetail = currentLicenseDetails[0] || {};
        const currentUploadedFiles = currentDetail.uploadedFiles || [];

        return {
          ...prev,
          licenseDetails: [
            {
              ...currentDetail,
              specialClaimsEvidence: [], // Clear pending files
              uploadedFiles: [...currentUploadedFiles, ...uploadResponses.map(r => r.data)],
            },
          ],
        };
      });
    } catch (error: any) {
      setEvidenceError(`Some files could not be uploaded. ${error?.message || 'Please try again.'}`);
    } finally {
      setUploadingFiles(false);
      setUploadProgress('');
    }
  };

  const handleSaveToDraft = async () => {
    // The form data is already in the correct format (licenseDetails array)
    await saveFormData();
  };

  const handleNext = async () => {
    const errors = validation.validateAll(form);
    // The form data is already in the correct format (licenseDetails array)
    const savedApplicantId = await saveFormData(undefined, undefined, true);

    if (!savedApplicantId && Object.keys(errors).length > 0) {
      triggerScrollToFirstError(errors);
      return;
    }

    if (savedApplicantId) {
      // Navigate to the Biometric Information step first
      navigateToNext(FORM_ROUTES.BIOMETRIC_INFO, savedApplicantId);
    }
  };

  const handlePrevious = async () => {
    if (applicantId) {
      await loadExistingData(applicantId);
      navigateToNext(FORM_ROUTES.LICENSE_HISTORY, applicantId);
    } else {
      router.back();
    }
  };

  // Show loading state if data is being loaded
  if (isLoading) {
    return <FormSkeleton title="License Details" rows={4} />;
  }

  const detail = getLicenseDetail();
  const currentFiles = detail.specialClaimsEvidence || [];
  const uploadedFiles = detail.uploadedFiles || [];
  const totalFiles = currentFiles.length + uploadedFiles.length;

  // Debug: Log current form state on render
  return (
    <form ref={scrollFormRef} className='p-6'>
      <FormStepHeader
        title="License Details"
        subtitle="Specify the arms category, requested weapons, area of validity, and reasons for license requirement."
        stepNumber={6}
        totalSteps={10}
        applicationId={applicantId}
        acknowledgementNo={almsLicenseId ? String(almsLicenseId) : undefined}
        onRefresh={typeof loadExistingData === 'function' && applicantId ? () => loadExistingData(applicantId) : undefined}
        isRefreshing={isLoading}
      />

      {/* Display Applicant ID and License ID if available */}
      {false && (applicantId || almsLicenseId) && (
        <div className='mb-4 p-3 bg-blue-100 border border-blue-400 text-blue-700 rounded flex justify-between items-center'>
          <div className='flex flex-col'>
            {/* <strong>Application ID: {applicantId ?? '—'}</strong> */}</div>
          {typeof loadExistingData === 'function' && (
            <button
              type='button'
              onClick={() => applicantId && loadExistingData(applicantId)}
              disabled={isLoading}
              className='px-3 py-1 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50'
            >
              {isLoading ? 'Loading...' : 'Refresh Data'}
            </button>
          )}
        </div>
      )}

      {/* Display success/error messages */}
      {submitSuccess && (
        <div className='mb-4 p-3 bg-green-100 border border-green-400 text-green-700 rounded'>
          {submitSuccess}
        </div>
      )}
      {submitError && (
        <div className='mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded'>
          {submitError}
        </div>
      )}
      <div className='grid grid-cols-2 gap-8'>
        {/* Left column: 15 above 16 */}
        <div className='flex flex-col gap-8'>
          {/* 15. Need for license */}
          <div ref={registerFieldRef('needForLicense')} className='mb-4'>
            <Select
              label='15. Need for license (see note 1 below)'
              name='needForLicense'
              value={getLicenseDetail().needForLicense || ''}
              onChange={handleChange}
              onBlur={handleBlur as any}
              options={[
                { value: 'SELF_PROTECTION', label: 'Self-Protection' },
                { value: 'SPORTS', label: 'Sports' },
                { value: 'HEIRLOOM_POLICY', label: 'Heirloom Policy' },
              ]}
              placeholder='Select reason'
              required
              error={fieldErrors.needForLicense}
            />
          </div>
          {/* 16. Description of arms */}
          <div className='mb-4'>
            <div ref={registerFieldRef('armsCategory')}>
              <div className='font-medium mb-2'>
                16. Description of arms for which license is being sought
              </div>
              <div className='mb-2'>(a) Select any of the options</div>
              <div className='flex gap-6 mb-2'>
                <label className='flex items-center gap-2'>
                  <input
                    type='radio'
                    name='armsCategory'
                    value='RESTRICTED'
                    checked={getLicenseDetail().armsCategory === 'RESTRICTED'}
                    onChange={handleChange}
                  />{' '}
                  Restricted
                </label>
                <label className='flex items-center gap-2'>
                  <input
                    type='radio'
                    name='armsCategory'
                    value='PERMISSIBLE'
                    checked={getLicenseDetail().armsCategory === 'PERMISSIBLE'}
                    onChange={handleChange}
                  />{' '}
                  Permissible
                </label>
              </div>
              {fieldErrors.armsCategory && (
                <div className="flex items-center gap-1.5 text-red-600 text-xs font-medium mt-1.5 animate-fadeIn">
                  <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span>{fieldErrors.armsCategory}</span>
                </div>
              )}
            </div>
            <div ref={registerFieldRef('weaponSelection')}>
              <div className='mb-2'>(b) Select weapon types (multiple allowed)</div>
              <Select
                name='weaponSelection'
                value=""
                onChange={handleWeaponChange as any}
                onBlur={handleWeaponBlur}
                disabled={loadingWeapons}
                placeholder={loadingWeapons ? 'Loading weapons...' : 'Select weapon type to add'}
                options={weapons.map(weapon => ({ value: String(weapon.id), label: weapon.name }))}
                error={fieldErrors.weaponSelection}
              />
            </div>
            {/* Display selected weapons */}
            {getLicenseDetail().requestedWeaponIds?.length > 0 && (
              <div className='mt-2'>
                <div className='text-sm font-medium mb-1'>Selected Weapons:</div>
                <div className='flex flex-wrap gap-2'>
                  {getLicenseDetail().requestedWeaponIds.map((weaponId: number) => {
                    const weapon = weapons.find(w => w.id === weaponId);
                    return weapon ? (
                      <span
                        key={weaponId}
                        className='inline-flex items-center px-2 py-1 bg-blue-100 text-blue-800 text-xs rounded-full'
                      >
                        {weapon.name}
                        <button
                          type='button'
                          onClick={() =>
                            handleWeaponChange({ target: { value: String(weaponId) } } as any)
                          }
                          className='ml-1 text-blue-600 hover:text-blue-800'
                        >
                          ×
                        </button>
                      </span>
                    ) : null;
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Right column: 17 above 18 */}
        <div className='flex flex-col gap-8'>
          {/* 17. Areas within which applicant wishes to carry arms */}
          <div ref={registerFieldRef('areaOfValidity')} className='mb-4'>
            <div className='font-medium mb-1'>
              17. Areas within which applicant wishes to carry arms
            </div>
            <div className='text-xs text-gray-600 mb-1'>Select one option</div>
            <div className='flex gap-6'>
              <label className='flex items-center gap-2'>
                <input
                  type='radio'
                  name='areaOfValidity'
                  value='District-wide'
                  checked={getLicenseDetail().areaOfValidity === 'District-wide'}
                  onChange={(e) => handleAreaChange(e.target.value, e.target.checked)}
                />{' '}
                District
              </label>
              <label className='flex items-center gap-2'>
                <input
                  type='radio'
                  name='areaOfValidity'
                  value='State-wide'
                  checked={getLicenseDetail().areaOfValidity === 'State-wide'}
                  onChange={(e) => handleAreaChange(e.target.value, e.target.checked)}
                />{' '}
                State
              </label>
              <label className='flex items-center gap-2'>
                <input
                  type='radio'
                  name='areaOfValidity'
                  value='Throughout India'
                  checked={getLicenseDetail().areaOfValidity === 'Throughout India'}
                  onChange={(e) => handleAreaChange(e.target.value, e.target.checked)}
                />{' '}
                Throughout India
              </label>
            </div>
            {fieldErrors.areaOfValidity && (
              <div className="flex items-center gap-1.5 text-red-600 text-xs font-medium mt-1.5 animate-fadeIn">
                <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path
                    fillRule="evenodd"
                    d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>{fieldErrors.areaOfValidity}</span>
              </div>
            )}
            {getLicenseDetail().areaOfValidity === 'Throughout India' && (
              <p className='mt-2 rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-xs text-yellow-800'>
                A license valid throughout India cannot be approved locally: the Commissioner of
                Police can only recommend or not recommend it.
              </p>
            )}
          </div>

          {/* Ammunition Description */}
          <div ref={registerFieldRef('ammunitionDescription')} className='mb-4'>
            <Input
              label='Ammunition Description'
              name='ammunitionDescription'
              value={getLicenseDetail().ammunitionDescription || ''}
              onChange={handleChange}
              onBlur={handleBlur}
              placeholder='e.g., 50 rounds of .32 bore ammunition'
              required
              error={fieldErrors.ammunitionDescription}
            />
          </div>
          {/* 18. Claims for special consideration */}
          <div ref={registerFieldRef('specialConsiderationReason')} className='mb-4'>
            <label className='block font-medium mb-1'>
              18. Claims for special consideration for obtaining the licence, if any <span className='text-red-500'>*</span>
            </label>
            <span className='block italic text-xs text-gray-500 mb-2'>
              (attach documentary evidence)
            </span>
            <textarea
              name='specialConsiderationReason'
              value={getLicenseDetail().specialConsiderationReason || ''}
              onChange={handleChange}
              onBlur={handleBlur}
              className={`w-full border rounded px-3 py-2 mb-2 focus:outline-none focus:ring-2 focus:ring-blue-400 ${fieldErrors.specialConsiderationReason ? 'border-red-500' : 'border-gray-300'}`}
              rows={2}
              placeholder='e.g., Threat perception due to business disputes'
            />
            {fieldErrors.specialConsiderationReason && (
              <div className="flex items-center gap-1.5 text-red-600 text-xs font-medium mt-1.5 animate-fadeIn">
                <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path
                    fillRule="evenodd"
                    d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>{fieldErrors.specialConsiderationReason}</span>
              </div>
            )}

            {/* Document Upload Section */}
            <div className={`border-2 border-dashed rounded-lg p-4 transition-colors ${totalFiles >= 1 ? 'border-gray-200 bg-gray-50' : 'border-gray-300 hover:border-blue-400'}`}>
              <div className='text-center'>
                <svg
                  className={`mx-auto h-12 w-12 ${totalFiles >= 1 ? 'text-gray-300' : 'text-gray-400'}`}
                  stroke='currentColor'
                  fill='none'
                  viewBox='0 0 48 48'
                >
                  <path
                    d='M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02'
                    strokeWidth='2'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  />
                </svg>
                <div className='mt-4'>
                  <label htmlFor='specialClaimsEvidence' className={totalFiles >= 1 ? 'cursor-not-allowed' : 'cursor-pointer'}>
                    <span className={`mt-2 block text-sm font-medium ${totalFiles >= 1 ? 'text-gray-400' : 'text-gray-900'}`}>
                      {uploadingFiles ? 'Uploading...' : totalFiles >= 1 ? 'Document Uploaded' : 'Upload documentary evidence'}
                    </span>
                    <span className='mt-1 block text-xs text-gray-500'>
                      {totalFiles >= 1 ? 'Remove the current document to upload a new one' : 'PDF, DOC, DOCX, JPG, PNG up to 3MB • Only 1 file allowed'}
                    </span>
                  </label>
                  <input
                    id='specialClaimsEvidence'
                    name='specialClaimsEvidence'
                    type='file'
                    className='sr-only'
                    accept='.pdf,.doc,.docx,.jpg,.jpeg,.png'
                    onChange={handleFileChange}
                    disabled={uploadingFiles || totalFiles >= 1}
                  />
                </div>
              </div>

              {evidenceError && (
                <p className='mt-2 text-sm text-red-600' role='alert'>
                  {evidenceError}
                </p>
              )}

              {/* Upload Progress */}
              {uploadingFiles && uploadProgress && (
                <div className='mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg'>
                  <div className='flex items-center'>
                    <svg
                      className='animate-spin h-5 w-5 text-blue-500 mr-2'
                      fill='none'
                      viewBox='0 0 24 24'
                    >
                      <circle
                        className='opacity-25'
                        cx='12'
                        cy='12'
                        r='10'
                        stroke='currentColor'
                        strokeWidth='4'
                      ></circle>
                      <path
                        className='opacity-75'
                        fill='currentColor'
                        d='M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z'
                      ></path>
                    </svg>
                    <span className='text-sm text-blue-700'>{uploadProgress}</span>
                  </div>
                </div>
              )}

              {/* Show uploaded files (from API) */}
              {getLicenseDetail().uploadedFiles && getLicenseDetail().uploadedFiles.length > 0 && (
                <div className='mt-4 space-y-2'>
                  <div className='text-sm font-medium text-gray-700'>
                    Uploaded Documents ({getLicenseDetail().uploadedFiles.length}):
                  </div>
                  {getLicenseDetail().uploadedFiles.map((uploadedFile: any, index: number) => (
                    <div
                      key={`uploaded-${index}`}
                      className='flex items-center justify-between p-3 bg-green-50 border border-green-200 rounded-lg'
                    >
                      <div className='flex items-center'>
                        <svg
                          className='h-5 w-5 text-green-400 mr-2'
                          fill='currentColor'
                          viewBox='0 0 20 20'
                        >
                          <path
                            fillRule='evenodd'
                            d='M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z'
                            clipRule='evenodd'
                          />
                        </svg>
                        <div>
                          <span className='text-sm text-green-700 font-medium'>
                            {uploadedFile.fileName}
                          </span>
                          <div className='text-xs text-green-600'>
                            {(uploadedFile.fileSize / 1024 / 1024).toFixed(2)} MB • Uploaded
                          </div>
                        </div>
                      </div>
                      <button
                        type='button'
                        onClick={() => removeFile(index, true)}
                        className='text-red-500 hover:text-red-700 p-1'
                        title='Remove file'
                      >
                        <svg className='h-5 w-5' fill='currentColor' viewBox='0 0 20 20'>
                          <path
                            fillRule='evenodd'
                            d='M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z'
                            clipRule='evenodd'
                          />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Show local files (pending upload) */}
              {getLicenseDetail().specialClaimsEvidence &&
                getLicenseDetail().specialClaimsEvidence.length > 0 && (
                  <div className='mt-4 space-y-2'>
                    <div className='text-sm font-medium text-gray-700'>
                      Pending Upload ({getLicenseDetail().specialClaimsEvidence.length}):
                    </div>
                    {getLicenseDetail().specialClaimsEvidence.map((file: File, index: number) => (
                      <div
                        key={`pending-${index}`}
                        className='flex items-center justify-between p-3 bg-yellow-50 border border-yellow-200 rounded-lg'
                      >
                        <div className='flex items-center'>
                          <svg
                            className='h-5 w-5 text-yellow-400 mr-2'
                            fill='currentColor'
                            viewBox='0 0 20 20'
                          >
                            <path
                              fillRule='evenodd'
                              d='M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z'
                              clipRule='evenodd'
                            />
                          </svg>
                          <div>
                            <span className='text-sm text-yellow-700 font-medium'>{file.name}</span>
                            <div className='text-xs text-yellow-600'>
                              {(file.size / 1024 / 1024).toFixed(2)} MB • Waiting for Application ID
                            </div>
                          </div>
                        </div>
                        <button
                          type='button'
                          onClick={() => removeFile(index, false)}
                          className='text-red-500 hover:text-red-700 p-1'
                          title='Remove file'
                        >
                          <svg className='h-5 w-5' fill='currentColor' viewBox='0 0 20 20'>
                            <path
                              fillRule='evenodd'
                              d='M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z'
                              clipRule='evenodd'
                            />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}


            </div>
          </div>
          {/* 19. Details for an application for license in Form IV */}
          <div className='mb-4'>
            <div className='font-medium mb-3'>
              19. Details for an application for license in Form IV
            </div>

            {/* (a) Place or area for which the licence is sought */}
            <div ref={registerFieldRef('licencePlaceArea')} className='mb-4'>
              <label className='block text-sm font-medium text-gray-700 mb-1'>
                (a) Place or area for which the licence is sought <span className='text-red-500'>*</span>
              </label>
              <input
                type='text'
                name='licencePlaceArea'
                value={getLicenseDetail().licencePlaceArea || ''}
                onChange={handleChange}
                onBlur={handleBlur}
                className={`w-full border rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-400 ${fieldErrors.licencePlaceArea ? 'border-red-500' : 'border-gray-300'}`}
                placeholder='e.g., Hyderabad District'
              />
              {fieldErrors.licencePlaceArea && (
                <div className="flex items-center gap-1.5 text-red-600 text-xs font-medium mt-1.5 animate-fadeIn">
                  <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span>{fieldErrors.licencePlaceArea}</span>
                </div>
              )}
            </div>

            {/* (b) Specification of wild beasts */}
            <div ref={registerFieldRef('wildBeastsSpecification')} className='mb-4'>
              <label className='block text-sm font-medium text-gray-700 mb-1'>
                (b) Specification of the wild beasts which are permitted to be destroyed as per the
                permit granted under the Wild life (Protection) Act, 1972 (53 of 1972) to the
                applicant <span className='text-red-500'>*</span>
              </label>
              <textarea
                name='wildBeastsSpecification'
                value={getLicenseDetail().wildBeastsSpecification || ''}
                onChange={handleChange}
                onBlur={handleBlur}
                className={`w-full border rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-400 ${fieldErrors.wildBeastsSpecification ? 'border-red-500' : 'border-gray-300'}`}
                rows={3}
                placeholder='e.g., Wild boar and Nilgai as per permit'
              />
              {fieldErrors.wildBeastsSpecification && (
                <div className="flex items-center gap-1.5 text-red-600 text-xs font-medium mt-1.5 animate-fadeIn">
                  <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span>{fieldErrors.wildBeastsSpecification}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <FormFooter
        onSaveToDraft={handleSaveToDraft}
        onNext={handleNext}
        onPrevious={handlePrevious}
        isLoading={isSubmitting}
        errors={fieldErrors}
      />
    </form>
  );
};

export default LicenseDetails;
