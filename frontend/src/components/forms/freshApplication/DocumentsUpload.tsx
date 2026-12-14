"use client";
import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'react-toastify';
import { FormSkeleton } from '../elements/FormSkeleton';
import { FormStepHeader } from '../elements/FormStepHeader';
import FormFooter from '../elements/footer';
import { FileUploadService } from '../../../api/fileUploadService';
import { getFileTypeFromDisplayName, validateFileForDocumentType, DOCUMENT_TYPE_MAPPING } from '../../../config/documentTypes';
import { useApplicationForm } from '../../../hooks/useApplicationForm';
import { FORM_ROUTES } from '../../../config/formRoutes';
import { DocumentValidationService, DocumentValidationResult } from '../../../services/documentValidationService';
import { DocumentValidationBadge } from '../elements/DocumentValidationBadge';
import { WarningAlertModal } from '../elements/WarningAlertModal';
import { useScrollToFirstError } from '../../../utils/scrollToFirstError';

const DOCUMENT_TYPES_ORDER: readonly string[] = [
	'Aadhar Card',
	'PAN Card',
	'Training certificate',
	'Medical Reports',
	'Other state Arms License',
	'Existing Arms License',
	'Safe custody',
];

type UploadedFile = {
	file: File;
	uploading?: boolean;
	uploaded?: boolean;
	uploadId?: string | number;
	serverSize?: number; // size reported by server in bytes
	error?: string;
	previewUrl?: string; // For image/document preview
};

const initialState = {
	claims: '',
};

const DocumentsUpload = () => {
   const router = useRouter();
   const { formRef, registerFieldRef, triggerScrollToFirstError } = useScrollToFirstError(DOCUMENT_TYPES_ORDER);
   
   // Use the application form hook for proper state management and navigation
   const {
       applicantId,
		almsLicenseId,
       isSubmitting,
       submitError,
       submitSuccess,
       isLoading,
       saveFormData,
       navigateToNext,
       loadExistingData,
   } = useApplicationForm({
       initialState,
       formSection: 'license-details', // Use existing formSection type
   });
   
   // Get application ID from hook (which reads from URL params)
   const applicationId = applicantId;
   
   // State for each document type
   const documentTypes = [
	   'Aadhar Card',
	   'PAN Card',
	   'Training certificate',
	   'Medical Reports',
	   'Other state Arms License',
	   'Existing Arms License',
	   'Safe custody'
   ];
	// Documents that are mandatory before proceeding
	const requiredDocuments = ['Aadhar Card', 'PAN Card'];
	const requiredDocumentLabels: Record<string, string> = {
		'Aadhar Card': 'Aadhaar Card',
		'PAN Card': 'PAN Card',
	};
   const [files, setFiles] = useState<{ [key: string]: UploadedFile[] }>({});
   const [fileError, setFileError] = useState<{ [key: string]: string }>({});
   const [previewDocument, setPreviewDocument] = useState<{ url: string; name: string; type: string } | null>(null);
   const [validatingDoc, setValidatingDoc] = useState<{ [key: string]: boolean }>({});
   const [validationResults, setValidationResults] = useState<{ [key: string]: DocumentValidationResult | null }>({});
   const [pendingReviewModal, setPendingReviewModal] = useState<{
	   docType: string;
	   file: File;
	   validationResult: DocumentValidationResult;
   } | null>(null);
   const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

	 // Create reverse mapping from backend fileType -> display name
	 const fileTypeToDisplay: Record<string, string> = {};
	 documentTypes.forEach(dt => {
		 const config = DOCUMENT_TYPE_MAPPING[dt];
		 if (config) {
			 fileTypeToDisplay[config.fileType] = dt;
		 }
	 });

	 // Hydrate files for an application from server when applicationId becomes available
	 useEffect(() => {
		 const loadUploadedFiles = async () => {
			 if (!applicationId) return;
			 try {
				 const serverFiles = await FileUploadService.getFiles(applicationId);
				 const grouped: { [key: string]: UploadedFile[] } = {};
				 (serverFiles || []).forEach((f: any) => {
					 const displayName = fileTypeToDisplay[f.fileType] || f.fileType || 'Other';
					 // create a lightweight File for UI display (empty blob)
					 const blob = new Blob([], { type: f.contentType || 'application/octet-stream' });
					 const fileObj = new File([blob], f.fileName || `file-${f.id}`, { type: f.contentType || 'application/octet-stream' });
					 const uploadedFile: UploadedFile = {
						 file: fileObj,
						 uploadId: f.id,
						 uploading: false,
						 uploaded: true,
						 serverSize: f.fileSize,
					 };
					 grouped[displayName] = [...(grouped[displayName] || []), uploadedFile];
				 });

				 // Merge server-side files with any local (unsaved) files; local wins
				 setFiles(prev => ({ ...grouped, ...prev }));
			 } catch {
				 // swallow errors for now - could set a file loading error state
			 }
		 };

		 loadUploadedFiles();
	 }, [applicationId]);


   // Generate preview URL using FileReader API
   const generatePreviewUrl = (file: File): Promise<string> => {
	   return new Promise((resolve, reject) => {
		   const reader = new FileReader();
		   reader.onload = (e) => {
			   if (e.target?.result) {
				   resolve(e.target.result as string);
			   } else {
				   reject(new Error('Failed to read file'));
			   }
		   };
		   reader.onerror = () => reject(new Error('File reading error'));
		   reader.readAsDataURL(file);
	   });
   };

   // Open document preview in modal
   const openPreview = (file: File, previewUrl?: string) => {
	   if (previewUrl) {
		   setPreviewDocument({
			   url: previewUrl,
			   name: file.name,
			   type: file.type
		   });
	   }
   };

   // Close preview modal
   const closePreview = () => {
	   setPreviewDocument(null);
   };

   const uploadValidatedFile = async (docType: string, file: File) => {
	   if (!applicationId) return;

	   // Generate preview URL for the file
	   let previewUrl: string | undefined;
	   try {
		   previewUrl = await generatePreviewUrl(file);
	   } catch (error) {
		   console.error('Failed to generate preview:', error);
	   }

	   // Create UploadedFile object with uploading state
	   const uploadedFile: UploadedFile = {
		   file,
		   uploading: true,
		   uploaded: false,
		   previewUrl,
	   };

	   // Add to files state immediately to show uploading status
	   setFiles((prev) => ({
		   ...prev,
		   [docType]: [...(prev[docType] || []), uploadedFile],
	   }));

	   try {
		   // Get FileType enum value
		   const fileType = getFileTypeFromDisplayName(docType);
		   
		   // Upload file
		   const response = await FileUploadService.uploadFile(
			   applicationId,
			   file,
			   fileType,
			   `${docType} document`
		   );

		   // Update file state with success
		   setFiles((prev) => ({
			   ...prev,
			   [docType]: prev[docType].map((f) =>
				   f.file === file
					   ? { ...f, uploading: false, uploaded: true, uploadId: response.data.id }
					   : f
			   ),
		   }));
	   } catch (error: any) {
		   // Update file state with error
		   setFiles((prev) => ({
			   ...prev,
			   [docType]: prev[docType].map((f) =>
				   f.file === file
					   ? { ...f, uploading: false, uploaded: false, error: error.message || 'Upload failed' }
					   : f
			   ),
		   }));

		   setFileError(prev => ({ 
			   ...prev, 
			   [docType]: error.message || 'Upload failed' 
		   }));
	   }
   };

   const handleReviewReUpload = () => {
	   if (!pendingReviewModal) return;
	   const { docType } = pendingReviewModal;
	   setPendingReviewModal(null);
	   setValidationResults(prev => ({ ...prev, [docType]: null }));
	   setFileError(prev => ({ ...prev, [docType]: '' }));
	   if (fileInputRefs.current[docType]) {
		   fileInputRefs.current[docType]!.value = '';
		   fileInputRefs.current[docType]!.click();
	   }
   };

   const handleReviewProceed = async () => {
	   if (!pendingReviewModal) return;
	   const { docType, file, validationResult } = pendingReviewModal;
	   setPendingReviewModal(null);
	   setValidationResults(prev => ({ ...prev, [docType]: validationResult }));
	   await uploadValidatedFile(docType, file);
   };

   const handleFileChange = (docType: string) => async (e: React.ChangeEvent<HTMLInputElement>) => {
	   if (e.target.files && applicationId) {
		   const newFiles = Array.from(e.target.files as FileList);
		   const hasUploaded = (files[docType] || []).some(f => f.uploaded || f.uploading);
		   if (hasUploaded || newFiles.length > 1) {
			   e.target.value = '';
			   return;
		   }
		   
		   for (const file of newFiles) {
			   // Validate file
			   const validation = validateFileForDocumentType(file, docType);
			   if (!validation.isValid) {
				   setFileError(prev => ({ ...prev, [docType]: validation.error || 'Invalid file' }));
				   continue;
			   }

			   // Clear any previous errors and validation results
			   setFileError(prev => ({ ...prev, [docType]: '' }));
			   setValidationResults(prev => ({ ...prev, [docType]: null }));

			   // Trigger content-based document validation (Only for Aadhaar and PAN Card)
			   if (DocumentValidationService.isOcrEligible(docType)) {
				   setValidatingDoc(prev => ({ ...prev, [docType]: true }));

				   try {
					   const valResult = await DocumentValidationService.validateDocument(file, docType);
					   setValidationResults(prev => ({ ...prev, [docType]: valResult }));

					   if (valResult.status === 'DOCUMENT_MISMATCH') {
						   setFileError(prev => ({
							   ...prev,
							   [docType]: valResult.message || `Document mismatch: Expected ${docType} but detected ${valResult.detectedType}.`
						   }));
						   setValidatingDoc(prev => ({ ...prev, [docType]: false }));
						   continue;
					   }

					   if (valResult.status === 'UNREADABLE') {
						   setFileError(prev => ({
							   ...prev,
							   [docType]: valResult.message || 'The uploaded document is unreadable or contains no text.'
						   }));
						   setValidatingDoc(prev => ({ ...prev, [docType]: false }));
						   continue;
					   }

					   if (valResult.status === 'INVALID_FILE') {
						   setFileError(prev => ({
							   ...prev,
							   [docType]: valResult.message || 'Invalid or unsupported file format.'
						   }));
						   setValidatingDoc(prev => ({ ...prev, [docType]: false }));
						   continue;
					   }

					   if (valResult.status === 'REVIEW_REQUIRED') {
						   setPendingReviewModal({
							   docType,
							   file,
							   validationResult: valResult,
						   });
						   setValidatingDoc(prev => ({ ...prev, [docType]: false }));
						   continue;
					   }
				   } catch (vErr: any) {
					   console.warn('[DocumentsUpload] Document validation check warning:', vErr);
				   } finally {
					   setValidatingDoc(prev => ({ ...prev, [docType]: false }));
				   }
			   }

			   await uploadValidatedFile(docType, file);
		   }
		   e.target.value = '';
	   } else if (!applicationId) {
		   setFileError(prev => ({ 
			   ...prev, 
			   [docType]: 'Application ID not found. Please save previous steps first.' 
		   }));
	   }
   };

   const removeFile = async (docType: string, idx: number) => {
	   const fileToRemove = files[docType]?.[idx];
	   if (!fileToRemove) return;

	   // If file was uploaded to server, try to delete it
	   if (fileToRemove.uploaded && fileToRemove.uploadId) {
		   try {
			   // Ensure uploadId is a number before calling deleteFile
			   const parsedId = typeof fileToRemove.uploadId === 'number'
				   ? fileToRemove.uploadId
				   : parseInt(String(fileToRemove.uploadId), 10);

			   if (!isNaN(parsedId)) {
				   await FileUploadService.deleteFile(parsedId);
			   }
		   } catch {
			   // Continue with local removal even if server deletion fails
		   }
	   }

	   // Revoke object URL if it exists to prevent memory leaks
	   if (fileToRemove.previewUrl && fileToRemove.previewUrl.startsWith('blob:')) {
		   URL.revokeObjectURL(fileToRemove.previewUrl);
	   }

	   // Remove from local state
	   setFiles((prev) => ({
		   ...prev,
		   [docType]: prev[docType].filter((_, i) => i !== idx),
	   }));
	   setValidationResults((prev) => ({ ...prev, [docType]: null }));
   };

	// Navigation handlers
	const handleSaveToDraft = async () => {
		await saveFormData();
	};

	const handleNext = async () => {
		// Ensure required documents are uploaded (uploaded === true)
		const missingErrors: Record<string, string> = {};
		for (const req of requiredDocuments) {
			const docFiles = files[req] || [];
			const uploadedCount = docFiles.filter(f => f.uploaded).length;
			if (uploadedCount === 0) {
				const docLabel = requiredDocumentLabels[req] || req;
				missingErrors[req] = `${docLabel} is required before proceeding.`;
			}
		}

		const mergedErrors = { ...fileError, ...missingErrors };
		const hasMissingRequired = Object.keys(missingErrors).length > 0;
		const hasExistingErrors = Object.values(fileError).some(msg => Boolean(msg && msg.trim()));
		if (hasMissingRequired || hasExistingErrors) {
			if (hasMissingRequired) {
				setFileError(prev => ({ ...prev, ...missingErrors }));
			}
			toast.error('Please fix validation errors in this section before marking it complete.', {
				toastId: 'documents-upload-validation-error',
			});
			triggerScrollToFirstError(mergedErrors);
			return;
		}

		const savedApplicantId = await saveFormData();

		if (savedApplicantId) {
			navigateToNext(FORM_ROUTES.PREVIEW, savedApplicantId);
		}
	};

	const handlePrevious = async () => {
		if (applicantId) {
			await loadExistingData(applicantId);
			navigateToNext(FORM_ROUTES.BIOMETRIC_INFO, applicantId);
		} else {
			router.back();
		}
	};

	// Show loading state if data is being loaded
	if (isLoading) {
		return <FormSkeleton title="Documents Upload" rows={4} />;
	}

	return (
		<form ref={formRef} className="p-6">
			<FormStepHeader
				title="Documents Upload"
				subtitle="Upload all required supporting documents (Identity Proof, Address Proof, Age Proof, Medical Certificate, etc.)."
				stepNumber={8}
				totalSteps={10}
				applicationId={applicationId}
				acknowledgementNo={almsLicenseId ? String(almsLicenseId) : undefined}
				onRefresh={typeof loadExistingData === 'function' && applicationId ? () => loadExistingData(applicationId) : undefined}
				isRefreshing={isLoading}
			/>
			
		{/* Display Application ID and License ID if available */}
		{false && (applicationId || almsLicenseId) && (
			<div className="mb-4 p-3 bg-blue-100 border border-blue-400 text-blue-700 rounded flex justify-between items-center">
				<div className="flex flex-col">
					{/* <strong>Application ID: {applicationId ?? '—'}</strong> */}</div>
				{typeof loadExistingData === 'function' && (
					<button
						type='button'
						onClick={() => applicationId && loadExistingData(applicationId)}
						disabled={isLoading}
						className='px-3 py-1 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50'
					>
						{isLoading ? 'Loading...' : 'Refresh Data'}
					</button>
				)}
			</div>
		)}			{/* Display success/error messages */}
			{submitSuccess && (
				<div className="mb-4 p-3 bg-green-100 border border-green-400 text-green-700 rounded">
					{submitSuccess}
				</div>
			)}
			{submitError && (
				<div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded">
					{submitError}
				</div>
			)}

			{/* Documents Summary */}
			{Object.keys(files).length > 0 && (
				<div className="mb-4 p-3 bg-gray-100 border border-gray-300 rounded">
					<div className="text-sm font-medium text-gray-700 mb-2">Upload Summary:</div>
					{documentTypes.map((docType) => {
						const docFiles = files[docType] || [];
						const uploadedCount = docFiles.filter(f => f.uploaded).length;
						const uploadingCount = docFiles.filter(f => f.uploading).length;
						const errorCount = docFiles.filter(f => f.error).length;
						
						if (docFiles.length === 0) return null;
						
						return (
							<div key={docType} className="text-xs text-gray-600 flex justify-between">
								<span>{docType}:</span>
								<span>
									{uploadedCount > 0 && <span className="text-green-600">{uploadedCount} uploaded</span>}
									{uploadingCount > 0 && <span className="text-blue-600 ml-2">{uploadingCount} uploading</span>}
									{errorCount > 0 && <span className="text-red-600 ml-2">{errorCount} failed</span>}
								</span>
							</div>
						);
					})}
				</div>
			)}
			<div className="mb-6">
				<div className="font-medium mb-2">18. Claims for special consideration for obtaining the license, if any</div>
				<div className="text-xs mb-2">(attach documentary evidence)</div>
				<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
					{documentTypes.map((docType) => (
						<div key={docType} ref={registerFieldRef(docType)} className="mb-2 border-2 border-dashed border-blue-300 rounded-lg p-2">
									<div className="font-semibold mb-1">
										{docType}
										{requiredDocuments.includes(docType) ? (
											<span className="ml-1 text-xs text-red-600 align-middle">(required)</span>
										) : (
											['Other state Arms License', 'Existing Arms License', 'Safe custody'].includes(docType) && (
												<span className="ml-1 text-xs text-gray-400 align-middle">(optional)</span>
											)
										)}
									</div>
							{(() => {
								const hasUploaded = (files[docType] || []).some(f => f.uploaded || f.uploading);
								return (
									<div className="flex flex-col items-center mb-1">
										<span className={`text-xl mb-1 ${hasUploaded ? 'text-gray-300' : 'text-blue-500'}`}>📤</span>
										{hasUploaded ? (
											<span className="text-gray-400 text-sm font-medium">Document Uploaded</span>
										) : (
											<label className="text-blue-700 underline cursor-pointer hover:text-blue-950 transition-colors">
												Browse
												<input
													ref={(el) => {
														fileInputRefs.current[docType] = el;
													}}
													type="file"
													className="hidden"
													accept=".jpg,.jpeg,.png,.pdf"
													onChange={handleFileChange(docType)}
													disabled={hasUploaded}
												/>
											</label>
										)}
										<span className="text-xs text-gray-500 mt-1">
											{hasUploaded ? 'Remove the current document to replace it' : 'Max 3 MB • Only 1 file allowed'}
										</span>
										{fileError[docType] && (
											<span className="text-xs text-red-500 mt-1">{fileError[docType]}</span>
										)}
										{DocumentValidationService.isOcrEligible(docType) && (
											<DocumentValidationBadge
												isValidating={validatingDoc[docType]}
												status={validationResults[docType]?.status}
												confidence={validationResults[docType]?.confidence}
												detectedType={validationResults[docType]?.detectedType}
												expectedType={docType}
												message={validationResults[docType]?.message}
											/>
										)}
									</div>
								);
							})()}
							<div className="text-xs text-gray-500 mb-1">Supported formats: .jpg, .jpeg, .png, .pdf</div>
							{/* Error message for file size/type is now always from validation, not hardcoded */}
							<div className="bg-white rounded-lg p-1">
								{(files[docType] || []).map((uploadedFile, idx) => (
									<div key={idx} className="flex items-center gap-2 border-b py-2">
										{/* Thumbnail Preview */}
										{uploadedFile.previewUrl && (
											<div 
												className="w-12 h-12 flex-shrink-0 cursor-pointer border rounded overflow-hidden hover:border-blue-500 transition-colors"
												onClick={() => openPreview(uploadedFile.file, uploadedFile.previewUrl)}
												title="Click to view full size"
											>
												{uploadedFile.file.type.startsWith('image/') ? (
													<img 
														src={uploadedFile.previewUrl} 
														alt={uploadedFile.file.name}
														className="w-full h-full object-cover"
													/>
												) : uploadedFile.file.type === 'application/pdf' ? (
													<div className="w-full h-full bg-red-100 flex items-center justify-center">
														<span className="text-2xl">📄</span>
													</div>
												) : (
													<div className="w-full h-full bg-gray-100 flex items-center justify-center">
														<span className="text-2xl">📁</span>
													</div>
												)}
											</div>
										)}
										
										<div className="flex items-center gap-2">
											{uploadedFile.uploading ? (
												<span className="text-xl animate-spin">⏳</span>
											) : uploadedFile.uploaded ? (
												<span className="text-xl text-green-500">✅</span>
											) : uploadedFile.error ? (
												<span className="text-xl text-red-500">❌</span>
											) : (
												<span className="text-xl">📁</span>
											)}
										</div>
										<div className="flex-1">
											<span className="text-xs">{uploadedFile.file.name}</span>
											<span className="text-gray-400 ml-2 text-xs">
												{Math.round(((uploadedFile.serverSize ?? uploadedFile.file.size) || 0) / 1024)}kb
											</span>
											{uploadedFile.uploading && (
												<span className="text-blue-500 ml-2 text-xs">Uploading...</span>
											)}
											{uploadedFile.uploaded && (
												<span className="text-green-500 ml-2 text-xs">✅ Submitted</span>
											)}
											{uploadedFile.error && (
												<span className="text-red-500 ml-2 text-xs">{uploadedFile.error}</span>
											)}
										</div>
										<button 
											type="button" 
											className="text-gray-400 hover:text-red-600" 
											onClick={() => removeFile(docType, idx)}
											disabled={uploadedFile.uploading}
										>
											✕
										</button>
									</div>
								))}
							</div>
						</div>
					))}
				</div>
			</div>
			<FormFooter
				onSaveToDraft={handleSaveToDraft}
				onNext={handleNext}
				onPrevious={handlePrevious}
				isLoading={isSubmitting}
				errors={fileError}
			/>

			{/* Document Preview Modal */}
			{previewDocument && (
				<div 
					className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50 p-4"
					onClick={closePreview}
				>
					<div 
						className="bg-white rounded-lg max-w-4xl max-h-[90vh] overflow-auto relative"
						onClick={(e) => e.stopPropagation()}
					>
						{/* Header */}
						<div className="sticky top-0 bg-white border-b px-4 py-3 flex justify-between items-center">
							<h3 className="font-semibold text-lg truncate">{previewDocument.name}</h3>
							<button 
								type="button"
								onClick={closePreview}
								className="text-gray-500 hover:text-gray-700 text-2xl leading-none"
							>
								✕
							</button>
						</div>
						
						{/* Preview Content */}
						<div className="p-4">
							{previewDocument.type.startsWith('image/') ? (
								<div className="flex justify-center">
									<img 
										src={previewDocument.url} 
										alt={previewDocument.name}
										className="max-w-full h-auto rounded"
										style={{ maxHeight: 'calc(90vh - 100px)' }}
									/>
									<div className="mt-2 text-center">
										<div className="inline-flex items-center gap-2 text-green-600 bg-green-50 px-3 py-1 rounded">
											<span className="text-xl">✓</span>
											<span className="text-sm font-medium">Submitted</span>
										</div>
									</div>
								</div>
							) : previewDocument.type === 'application/pdf' ? (
								<div className="space-y-4">
									<iframe
										src={previewDocument.url}
										className="w-full rounded border"
										style={{ height: 'calc(90vh - 150px)' }}
										title={previewDocument.name}
									/>
									<div className="text-center">
										<div className="inline-flex items-center gap-2 text-green-600 bg-green-50 px-3 py-1 rounded">
											<span className="text-xl">✓</span>
											<span className="text-sm font-medium">Submitted</span>
										</div>
									</div>
								</div>
							) : (
								<div className="text-center py-8">
									<span className="text-6xl">📄</span>
									<p className="mt-4 text-gray-600">Preview not available for this file type</p>
									<div className="mt-4">
										<div className="inline-flex items-center gap-2 text-green-600 bg-green-50 px-3 py-1 rounded">
											<span className="text-xl">✓</span>
											<span className="text-sm font-medium">Submitted</span>
										</div>
									</div>
								</div>
							)}
						</div>
					</div>
				</div>
			)}
			<WarningAlertModal
				isOpen={Boolean(pendingReviewModal)}
				title="Document Review Required"
				subtitle={pendingReviewModal ? `${pendingReviewModal.docType} — Verification Notice` : undefined}
				alertMessage={pendingReviewModal?.validationResult.message}
				description="You can re-upload a clearer scan of the document, or proceed with the current document for manual review."
				onBackdropClick={handleReviewReUpload}
				actions={
					<>
						<button
							type="button"
							onClick={handleReviewReUpload}
							className="px-5 py-2.5 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-lg font-medium text-sm transition-colors"
						>
							Re-Upload
						</button>
						<button
							type="button"
							onClick={handleReviewProceed}
							className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium text-sm transition-colors"
						>
							Proceed
						</button>
					</>
				}
			/>
		</form>
	);
};

export default DocumentsUpload;

