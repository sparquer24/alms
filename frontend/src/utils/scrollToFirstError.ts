import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type FieldRefRegistry = React.MutableRefObject<Record<string, HTMLElement | null>>;

/**
 * Finds the first field with a non-empty validation error in visual form order
 * and smoothly scrolls its container (or fallback form element) into view.
 *
 * @returns The name of the field scrolled to, or null if no invalid field was found.
 */
export function scrollToFirstError(
  errors: Record<string, string | undefined | null>,
  fieldOrder: readonly string[],
  fieldRefs: FieldRefRegistry,
  formContainerRef?: React.RefObject<HTMLElement | null>,
): string | null {
  if (!errors) return null;

  // Determine the first invalid field according to visual form order,
  // falling back to any remaining error keys not listed in fieldOrder.
  const orderedKeys = [
    ...fieldOrder,
    ...Object.keys(errors).filter((key) => !fieldOrder.includes(key)),
  ];

  const firstInvalidField = orderedKeys.find((key) => {
    const msg = errors[key];
    return typeof msg === 'string' && msg.trim().length > 0;
  });

  if (!firstInvalidField) return null;

  let targetElement: HTMLElement | null = fieldRefs.current[firstInvalidField] ?? null;

  // Fallback: locate the input/select/textarea inside the form container by name or id
  if (!targetElement && formContainerRef?.current) {
    const escapedName =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(firstInvalidField)
        : firstInvalidField.replace(/"/g, '\\"');
    targetElement = formContainerRef.current.querySelector<HTMLElement>(
      `[name="${escapedName}"], #${escapedName}`,
    );
  }

  if (!targetElement) return null;

  targetElement.scrollIntoView({
    behavior: 'smooth',
    block: 'center',
  });

  return firstInvalidField;
}

/**
 * Reusable React hook that manages field refs and scrolls smoothly to the
 * first invalid field in visual form order after validation errors render.
 */
export function useScrollToFirstError(fieldOrder: readonly string[]) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const pendingErrorsRef = useRef<Record<string, string | undefined | null> | null>(null);
  const [scrollTrigger, setScrollTrigger] = useState(0);

  const registerFieldRef = useCallback(
    (name: string) => (el: HTMLElement | null) => {
      fieldRefs.current[name] = el;
    },
    [],
  );

  const triggerScrollToFirstError = useCallback(
    (errors: Record<string, string | undefined | null>) => {
      if (!errors || Object.keys(errors).length === 0) return;
      pendingErrorsRef.current = errors;
      setScrollTrigger((prev) => prev + 1);
    },
    [],
  );

  useEffect(() => {
    if (scrollTrigger === 0 || !pendingErrorsRef.current) return;
    const errorsToScroll = pendingErrorsRef.current;
    pendingErrorsRef.current = null;
    scrollToFirstError(errorsToScroll, fieldOrder, fieldRefs, formRef);
  }, [scrollTrigger, fieldOrder]);

  return {
    formRef,
    fieldRefs,
    registerFieldRef,
    triggerScrollToFirstError,
  };
}
