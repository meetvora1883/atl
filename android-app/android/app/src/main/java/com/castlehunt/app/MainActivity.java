package com.castlehunt.app;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setTextZoom(100);
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                            "(function(){ return window.handleAndroidBackButton ? window.handleAndroidBackButton() : 'exit'; })()",
                            result -> {
                                if (result != null && result.contains("handled")) {
                                    return;
                                }
                                moveTaskToBack(true);
                            }
                    );
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }
}
