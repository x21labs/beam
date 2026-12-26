//! The one Beam AI editor owns a WebView, even while a floating panel displays it.
//! Changing the owner's Objective-C class breaks AppKit/WebKit observer teardown.
use objc2::{rc::Retained, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSFloatingWindowLevel, NSPanel, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use std::cell::RefCell;

thread_local! {
    static PANEL: RefCell<Option<Retained<NSPanel>>> = const { RefCell::new(None) };
}

pub fn current() -> Option<Retained<NSPanel>> {
    PANEL.with_borrow(Clone::clone)
}

pub fn attach(owner: &NSWindow) -> Result<Retained<NSPanel>, String> {
    if let Some(panel) = current() {
        return Ok(panel);
    }
    let content = owner.contentView().ok_or("Chat view is unavailable.")?;
    let delegate = owner
        .delegate()
        .ok_or("Chat window delegate is unavailable.")?;
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
        NSPanel::alloc(owner.mtm()),
        owner.contentRectForFrameRect(owner.frame()),
        owner.styleMask() | NSWindowStyleMask::NonactivatingPanel,
        NSBackingStoreType::Buffered,
        false,
    );
    // SAFETY: PANEL owns the panel until detach. AppKit must not release it on close.
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setTitle(&owner.title());
    panel.setContentMinSize(owner.contentMinSize());
    panel.setLevel(NSFloatingWindowLevel);
    panel.setHidesOnDeactivate(false);
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(false);
    panel.setCollectionBehavior(chat_window_behavior(owner.collectionBehavior()));

    // Tao's resize delegate expects an installed content view at all times.
    let first = owner.firstResponder();
    owner.orderOut(None);
    owner.setContentView(panel.contentView().as_deref());
    panel.setContentView(Some(&content));
    if let Some(responder) = first.filter(|r| r.downcast_ref::<NSWindow>().is_none()) {
        panel.makeFirstResponder(Some(&responder));
    }
    // The red button must go through Tao's CloseRequested and Beam's draft guard.
    panel.setDelegate(Some(&delegate));
    PANEL.with_borrow_mut(|slot| *slot = Some(panel.clone()));
    Ok(panel)
}

// Return the live WebView to Tao before switching back to a desktop window
// or destroying the editor. Clear the delegate first to avoid a second close event.
pub fn detach(owner: &NSWindow) {
    let Some(panel) = PANEL.with_borrow_mut(Option::take) else {
        return;
    };
    panel.setDelegate(None);
    panel.orderOut(None);
    owner.setContentView(panel.contentView().as_deref());
    if !panel.isMiniaturized()
        && !panel.isZoomed()
        && !panel.styleMask().contains(NSWindowStyleMask::FullScreen)
    {
        owner.setFrame_display(panel.frame(), false);
    }
    panel.close();
}

pub fn order_chat(chat: &NSWindow) {
    if chat.isMiniaturized() {
        chat.deminiaturize(None);
    }
    chat.orderFrontRegardless();
    chat.makeKeyAndOrderFront(None);
}

pub fn chat_window_behavior(current: NSWindowCollectionBehavior) -> NSWindowCollectionBehavior {
    use NSWindowCollectionBehavior as Behavior;
    let incompatible =
        Behavior::CanJoinAllSpaces | Behavior::FullScreenPrimary | Behavior::FullScreenNone;
    (current - incompatible) | Behavior::MoveToActiveSpace | Behavior::FullScreenAuxiliary
}
