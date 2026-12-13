import { useCallback, useState } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Icon } from './Icon';

/** Match the visual system while retaining keyboard navigation, typeahead, and native form values. */
export function Select({
  options,
  id,
  name,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  ...props
}) {
  const [localValue, setLocalValue] = useState(defaultValue ?? options[0]?.value ?? '');
  const [portalContainer, setPortalContainer] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const selectedValue = value ?? localValue;
  const selectedIndex = options.findIndex((option) => option.value === selectedValue);

  // A dialog is in the browser's top layer. Its menus must portal inside it, not behind it.
  const attachTrigger = useCallback((node) => {
    setPortalContainer(node?.closest('dialog') || null);
  }, []);

  function selectValue(key) {
    const next = options[Number(key.slice('item-'.length))];

    if (next) {
      setLocalValue(next.value);
      setInvalid(false);
      onChange?.({ target: { name, value: next.value } });
    }
  }

  return (
    <>
      {/* Preserve original API values in FormData while keeping native required validation. */}
      <select
        name={name}
        value={selectedValue}
        required={required}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="select-form-value"
        onChange={(event) => {
          setLocalValue(event.target.value);
          onChange?.(event);
        }}
        onInvalid={(event) => {
          event.preventDefault();
          setInvalid(true);
          document.getElementById(id)?.focus();
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <SelectPrimitive.Root
        value={selectedIndex < 0 ? '' : `item-${selectedIndex}`}
        onValueChange={selectValue}
        disabled={disabled}
        required={required}
      >
        <SelectPrimitive.Trigger
          ref={attachTrigger}
          id={id}
          className="select-trigger"
          aria-invalid={invalid || undefined}
          {...props}
        >
          <SelectPrimitive.Value placeholder="Choose an option" />
          <SelectPrimitive.Icon className="select-chevron">
            <Icon name="chevron" size={16} />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal container={portalContainer}>
          <SelectPrimitive.Content
            className="select-menu"
            position="popper"
            sideOffset={6}
            collisionPadding={12}
          >
            <SelectPrimitive.ScrollUpButton className="select-scroll">
              <Icon name="chevron-up" size={14} />
            </SelectPrimitive.ScrollUpButton>
            <SelectPrimitive.Viewport className="select-viewport">
              {options.map((option, index) => (
                <SelectPrimitive.Item
                  key={option.value}
                  value={`item-${index}`}
                  disabled={option.disabled}
                  className="select-option"
                >
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="select-check">
                    <Icon name="check" size={15} />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
            <SelectPrimitive.ScrollDownButton className="select-scroll">
              <Icon name="chevron" size={14} />
            </SelectPrimitive.ScrollDownButton>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
      {invalid && <small role="alert">Choose an option to continue.</small>}
    </>
  );
}
